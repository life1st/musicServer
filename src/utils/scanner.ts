import fs from 'fs/promises'
import { readFileSync } from 'fs'
import os from 'os'
import path from 'path'
import { isMusicFile } from './file'

export const DEFAULT_SCAN_IGNORE_NAMES = new Set([
    'streams',
    'thumb',
    'raw',
    'Recycle',
    '$RECYCLE.BIN',
    '@eaDir',
    '.DS_Store',
    '.Trash',
    '.Trashes',
    'System Volume Information',
])

const EXTERNAL_COVER_ORDER = [
    'cover.jpg',
    'cover.jpeg',
    'cover.png',
    'cover.webp',
    'folder.jpg',
    'folder.jpeg',
    'folder.png',
    'folder.webp',
    'front.jpg',
    'front.jpeg',
    'front.png',
]

const ARTIST_COVER_ORDER = [
    'artist.jpg',
    'artist.jpeg',
    'artist.png',
    'artist.webp',
]

export const EXTERNAL_COVER_NAMES = new Set(EXTERNAL_COVER_ORDER)
export const ARTIST_COVER_NAMES = new Set(ARTIST_COVER_ORDER)

const EXTERNAL_COVER_PRIORITY = new Map(
    EXTERNAL_COVER_ORDER.map((name, idx) => [name, idx])
)

const ARTIST_COVER_PRIORITY = new Map(
    ARTIST_COVER_ORDER.map((name, idx) => [name, idx])
)

export const getExtraIgnoreNames = (): Set<string> => {
    const raw = process.env.MUSIC_SERVER_SCAN_IGNORE
    if (!raw) return new Set()
    const names = raw
        .split(',')
        .map(s => s.trim())
        .filter(Boolean)
    return new Set(names)
}

export const shouldIgnoreEntry = (name: string, extraIgnore?: Set<string>): boolean => {
    if (!name) return true
    if (name.startsWith('.')) return true
    if (DEFAULT_SCAN_IGNORE_NAMES.has(name)) return true
    if (extraIgnore?.has(name)) return true
    return false
}

export const shouldIgnorePath = (
    filePath: string,
    rootDir?: string,
    extraIgnore?: Set<string>,
): boolean => {
    if (!filePath) return false
    if (rootDir) {
        const rel = path.relative(path.resolve(rootDir), path.resolve(filePath))
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
            return rel.split(/[\\/]+/).filter(Boolean).some(seg => shouldIgnoreEntry(seg, extraIgnore))
        }
        return shouldIgnoreEntry(path.basename(filePath), extraIgnore)
    }
    return filePath.split(/[\\/]+/).filter(Boolean).some(seg => shouldIgnoreEntry(seg, extraIgnore))
}

const readCgroupMemoryLimitBytes = (): number | null => {
    if (process.platform !== 'linux') return null
    for (const filePath of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
        try {
            const raw = readFileSync(filePath, 'utf8').trim()
            if (!raw || raw === 'max') continue
            const val = Number(raw)
            if (Number.isFinite(val) && val > 0 && val < 1e15) {
                return val
            }
        } catch {
            // ignore unavailable cgroup path
        }
    }
    return null
}

export const computeScanWorkerCount = (opts?: {
    envConcurrency?: string;
    cpuCount?: number;
    totalMemBytes?: number;
}): number => {
    const rawEnv = opts?.envConcurrency ?? process.env.MUSIC_SERVER_SCAN_CONCURRENCY
    if (rawEnv !== undefined && rawEnv.trim() !== '') {
        const parsed = Number.parseInt(rawEnv.trim(), 10)
        if (Number.isFinite(parsed) && parsed > 0) {
            return Math.min(16, Math.max(1, parsed))
        }
    }

    const cpuCount = Math.max(1, opts?.cpuCount ?? (os.cpus().length || 1))
    const hostMem = os.totalmem()
    const cgroupMem = opts?.totalMemBytes !== undefined ? null : readCgroupMemoryLimitBytes()
    const effectiveMem = opts?.totalMemBytes ?? (cgroupMem ? Math.min(hostMem, cgroupMem) : hostMem)
    const totalMemBytes = Math.max(0, effectiveMem)
    const cpuLimit = Math.max(cpuCount - 1, 1)
    const memLimit = Math.max(Math.floor(totalMemBytes / (512 * 1024 * 1024)), 1)
    return Math.min(cpuLimit, memLimit, 4)
}

export interface ScanDirectoryError {
    path: string;
    error: string;
}

export interface ScanDirectoryResult {
    musicFiles: string[];
    dirCovers: Map<string, string>;
    artistCovers: Map<string, string>;
    errors: ScanDirectoryError[];
    rootReadable: boolean;
}

const recordExternalCover = (dirCovers: Map<string, string>, dirPath: string, fileName: string, fullPath: string) => {
    const lower = fileName.toLowerCase()
    const priority = EXTERNAL_COVER_PRIORITY.get(lower)
    if (priority === undefined) return

    const existing = dirCovers.get(dirPath)
    if (!existing) {
        dirCovers.set(dirPath, fullPath)
        return
    }
    const existingPriority = EXTERNAL_COVER_PRIORITY.get(path.basename(existing).toLowerCase()) ?? Number.MAX_SAFE_INTEGER
    if (priority < existingPriority) {
        dirCovers.set(dirPath, fullPath)
    }
}

const recordArtistCover = (artistCovers: Map<string, string>, dirPath: string, fileName: string, fullPath: string) => {
    const lower = fileName.toLowerCase()
    const priority = ARTIST_COVER_PRIORITY.get(lower)
    if (priority === undefined) return

    const existing = artistCovers.get(dirPath)
    if (!existing) {
        artistCovers.set(dirPath, fullPath)
        return
    }
    const existingPriority = ARTIST_COVER_PRIORITY.get(path.basename(existing).toLowerCase()) ?? Number.MAX_SAFE_INTEGER
    if (priority < existingPriority) {
        artistCovers.set(dirPath, fullPath)
    }
}

export const scanDirectoryTree = async (
    rootDir: string,
    opts?: {
        dirConcurrency?: number;
        extraIgnore?: Set<string>;
        signal?: AbortSignal;
    }
): Promise<ScanDirectoryResult> => {
    const dirConcurrency = Math.max(1, Math.floor(opts?.dirConcurrency ?? 8))
    const extraIgnore = opts?.extraIgnore ?? getExtraIgnoreNames()
    const signal = opts?.signal

    const musicFiles: string[] = []
    const dirCovers = new Map<string, string>()
    const artistCovers = new Map<string, string>()
    const errors: ScanDirectoryError[] = []
    const visitedRealDirs = new Set<string>()
    const seenMusicFiles = new Set<string>()

    let rootReal: string
    try {
        const rootStat = await fs.stat(rootDir)
        if (!rootStat.isDirectory()) {
            return {
                musicFiles,
                dirCovers,
                artistCovers,
                errors: [{ path: rootDir, error: 'root path is not a directory' }],
                rootReadable: false,
            }
        }
        rootReal = await fs.realpath(rootDir)
    } catch (err: any) {
        return {
            musicFiles,
            dirCovers,
            artistCovers,
            errors: [{ path: rootDir, error: err?.message || String(err) }],
            rootReadable: false,
        }
    }

    visitedRealDirs.add(rootReal)
    const queue: Array<{ dirPath: string; realPath: string }> = [{ dirPath: rootDir, realPath: rootReal }]
    let inFlight = 0

    const processDir = async (item: { dirPath: string; realPath: string }) => {
        if (signal?.aborted) return
        let entries
        try {
            entries = await fs.readdir(item.dirPath, { withFileTypes: true })
        } catch (err: any) {
            errors.push({ path: item.dirPath, error: err?.message || String(err) })
            return
        }

        for (const entry of entries) {
            if (signal?.aborted) return
            if (shouldIgnoreEntry(entry.name, extraIgnore)) continue

            const fullPath = path.join(item.dirPath, entry.name)
            if (entry.isSymbolicLink()) {
                try {
                    const [stat, targetReal] = await Promise.all([
                        fs.stat(fullPath),
                        fs.realpath(fullPath),
                    ])
                    if (stat.isDirectory()) {
                        if (!visitedRealDirs.has(targetReal)) {
                            visitedRealDirs.add(targetReal)
                            queue.push({ dirPath: fullPath, realPath: targetReal })
                        }
                    } else if (stat.isFile()) {
                        if (isMusicFile(fullPath)) {
                            if (!seenMusicFiles.has(fullPath)) {
                                seenMusicFiles.add(fullPath)
                                musicFiles.push(fullPath)
                            }
                        } else if (EXTERNAL_COVER_NAMES.has(entry.name.toLowerCase())) {
                            recordExternalCover(dirCovers, item.dirPath, entry.name, fullPath)
                        } else if (ARTIST_COVER_NAMES.has(entry.name.toLowerCase())) {
                            recordArtistCover(artistCovers, item.dirPath, entry.name, fullPath)
                        }
                    }
                } catch (err: any) {
                    if (err?.code === 'ENOENT' || err?.code === 'ELOOP') {
                        console.warn('[scan] skip broken symlink:', fullPath, err?.message || err)
                    } else {
                        errors.push({ path: fullPath, error: err?.message || String(err) })
                    }
                }
                continue
            }

            if (entry.isDirectory()) {
                const childReal = path.join(item.realPath, entry.name)
                if (!visitedRealDirs.has(childReal)) {
                    visitedRealDirs.add(childReal)
                    queue.push({ dirPath: fullPath, realPath: childReal })
                }
                continue
            }

            if (entry.isFile()) {
                if (isMusicFile(fullPath)) {
                    if (!seenMusicFiles.has(fullPath)) {
                        seenMusicFiles.add(fullPath)
                        musicFiles.push(fullPath)
                    }
                } else if (EXTERNAL_COVER_NAMES.has(entry.name.toLowerCase())) {
                    recordExternalCover(dirCovers, item.dirPath, entry.name, fullPath)
                } else if (ARTIST_COVER_NAMES.has(entry.name.toLowerCase())) {
                    recordArtistCover(artistCovers, item.dirPath, entry.name, fullPath)
                }
            }
        }
    }

    await new Promise<void>(resolve => {
        const schedule = () => {
            if (signal?.aborted) {
                if (inFlight === 0) resolve()
                return
            }
            while (inFlight < dirConcurrency && queue.length > 0) {
                const next = queue.pop()!
                inFlight++
                void processDir(next).finally(() => {
                    inFlight--
                    schedule()
                })
            }
            if (inFlight === 0 && queue.length === 0) {
                resolve()
            }
        }
        schedule()
    })

    return {
        musicFiles,
        dirCovers,
        artistCovers,
        errors,
        rootReadable: true,
    }
}
