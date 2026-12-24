import { createReadStream, existsSync } from 'fs'
import fs from 'fs/promises'
import path from 'path'
import { Worker } from 'worker_threads'
import { COVER_DIR, MUSIC_DIR } from '../utils/path'
import { updateMusicID3 } from '../utils/file'
import { getMusicData } from '../utils/music'
import { getAlbumId } from '../utils/album'
import {
    computeScanWorkerCount,
    getExtraIgnoreNames,
    scanDirectoryTree,
    shouldIgnorePath,
} from '../utils/scanner'
import { libraryModel } from '../model/libraryModel'
import { albumModel } from '../model/albumModel'
import { playlistModel } from '../model/playlistModel'
import { trackSemanticsModel } from '../model/trackSemanticsModel'
import { album as albumController } from './album'
import { Music } from '../types/Music'
import { RESP_STATE } from '../shareCommon/consts'
import { excludeProps, filterExistProps } from '../utils/obj'
import { artistUtil } from '../utils/artists'
import { artistCoverFetcher } from '../utils/artistCoverProvider'
import { deleteCachedLyric } from '../utils/lyrics'
import type { GetMusicMetaResult, GetMusicMetaTask } from '../tasks/getMusicMeta'
import type { PrunePreview } from '../types/libraryTask'

const BATCH_SIZE = 50
const WORKER_TASK_TIMEOUT_MS = 30_000
const MAX_WORKER_RESTARTS = 20
const WORKER_MAX_OLD_GEN_MB = 256
const MAX_STATUS_ERRORS = 50
const MAX_LOG_BUFFER = 500
const MAX_PRUNE_PREVIEW_SAMPLES = 20
const STATUS_BROADCAST_INTERVAL_MS = 250
const DETAILED_LOG_THRESHOLD = 200
const DEFAULT_DIR_CONCURRENCY = 8
const DEFAULT_STAT_CONCURRENCY = 16
const LYRIC_DELETE_CONCURRENCY = 8

const clampInt = (val: unknown, fallback: number, min: number, max: number): number => {
    const num = Number(val)
    if (!Number.isFinite(num)) return fallback
    return Math.min(max, Math.max(min, Math.floor(num)))
}

export type ScanPhase = 'idle' | 'discovering' | 'parsing' | 'pruning' | 'compacting'
export type ScanLogLevel = 'info' | 'warn' | 'error'

export interface ScanLogEntry {
    id: number;
    scanId: string;
    ts: number;
    level: ScanLogLevel;
    phase: ScanPhase;
    message: string;
    path?: string;
}

export interface ScanSseEvent {
    event: 'snapshot' | 'status' | 'log' | 'done';
    id?: number;
    data: unknown;
}

export interface ScanSnapshot {
    status: ScanStatus;
    logs: ScanLogEntry[];
    reset: boolean;
    truncated: boolean;
    latestLogId: number;
}

export interface ScanConfig {
    skipExist?: boolean;
    skipDeleted?: boolean;
    checkModified?: boolean;
    pruneMissing?: boolean;
    pruneOnly?: boolean;
    workerCount?: number;
    dirConcurrency?: number;
    statConcurrency?: number;
    musicDir?: string;
}

export interface ScanStatus {
    scanId: string | null;
    isScanning: boolean;
    phase: ScanPhase;
    discovered: number;
    queued: number;
    processed: number;
    added: number;
    updated: number;
    skipped: number;
    pruned: number;
    failed: number;
    workerCount: number;
    startedAt: number | null;
    lastFinishedAt: number | null;
    lastDurationMs: number | null;
    waiting: string[];
    errors: Array<{ path: string; error: string }>;
    skippedPruneReason?: string;
}

export type PruneReason = 'ignored' | 'missing' | 'corrupt'

export interface PruneCandidate {
    id: string;
    albumId?: string;
    reason: PruneReason;
}

export interface PruneMetaEntry {
    id: string;
    albumId?: string;
}

export interface ComputePruneCandidatesOptions {
    musicDir: string;
    extraIgnore?: Set<string>;
    rootReadable: boolean;
    dirErrorsCount: number;
    pruneMissing: boolean;
}

export interface ComputePruneCandidatesResult {
    toRemove: Map<string, PruneCandidate>;
    counts: {
        ignored: number;
        corrupt: number;
        missing: number;
    };
    skippedReason?: string;
}

export const computePruneCandidates = (
    existingMap: ReadonlyMap<string, PruneMetaEntry>,
    discoveredSet: ReadonlySet<string>,
    opts: ComputePruneCandidatesOptions,
): ComputePruneCandidatesResult => {
    const {
        musicDir,
        extraIgnore,
        rootReadable,
        dirErrorsCount,
        pruneMissing,
    } = opts
    const toRemove = new Map<string, PruneCandidate>()
    const counts = { ignored: 0, corrupt: 0, missing: 0 }

    for (const [existingPath, meta] of existingMap.entries()) {
        if (shouldIgnorePath(existingPath, musicDir, extraIgnore)) {
            toRemove.set(existingPath, { id: meta.id, albumId: meta.albumId, reason: 'ignored' })
            counts.ignored++
        } else if ((!meta.id || !meta.id.trim()) && rootReadable && !discoveredSet.has(existingPath)) {
            toRemove.set(existingPath, { id: meta.id, albumId: meta.albumId, reason: 'corrupt' })
            counts.corrupt++
        }
    }

    let skippedReason: string | undefined
    if (pruneMissing) {
        if (!rootReadable) {
            skippedReason = '音乐目录不可读，已跳过清理'
        } else if (dirErrorsCount > 0) {
            skippedReason = `有 ${dirErrorsCount} 个目录读取失败，为避免误删已跳过清理失效曲目`
        } else {
            for (const [existingPath, meta] of existingMap.entries()) {
                if (!discoveredSet.has(existingPath) && !toRemove.has(existingPath)) {
                    toRemove.set(existingPath, { id: meta.id, albumId: meta.albumId, reason: 'missing' })
                    counts.missing++
                }
            }
        }
    }

    return {
        toRemove,
        counts,
        ...(skippedReason ? { skippedReason } : {}),
    }
}

interface ScanQueueItem {
    musicPath: string;
    fallbackCoverPath?: string;
    stat?: { size: number; mtimeMs: number };
    existingId?: string;
    existingAlbumId?: string;
}

interface PendingPersistItem {
    music: Music;
    existingId?: string;
    existingAlbumId?: string;
}

const createInitialStatus = (): ScanStatus => ({
    scanId: null,
    isScanning: false,
    phase: 'idle',
    discovered: 0,
    queued: 0,
    processed: 0,
    added: 0,
    updated: 0,
    skipped: 0,
    pruned: 0,
    failed: 0,
    workerCount: 0,
    startedAt: null,
    lastFinishedAt: null,
    lastDurationMs: null,
    waiting: [],
    errors: [],
})

const formatDisplayPath = (targetPath: string, rootDir: string): string => {
    const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath))
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return rel
    }
    return targetPath
}

const loadKnownAlbumCovers = async (): Promise<Set<string>> => {
    const covers = new Set<string>()
    try {
        const files = await fs.readdir(COVER_DIR)
        for (const file of files) {
            if (file.endsWith('.jpg')) {
                covers.add(file.slice(0, -4))
            }
        }
    } catch {
        // cover dir may not exist yet or be empty
    }
    return covers
}

class Library {
    isScanning = false
    scanningQueue: string[] = []
    finishCount = 0

    private status: ScanStatus = createInitialStatus()
    private activeScanPromise: Promise<ScanStatus> | null = null
    private abortController: AbortController | null = null
    private activeWorkers = new Set<Worker>()
    private logSeq = 0
    private scanSeq = 0
    private logBuffer: ScanLogEntry[] = []
    private lastStatusBroadcastAt = 0
    private sseSubscribers = new Set<{ onEvent: (ev: ScanSseEvent) => void; onClose: () => void }>()
    private metaUpdateLocks = new Map<string, Promise<unknown>>()

    private emitSse(ev: ScanSseEvent): void {
        for (const sub of Array.from(this.sseSubscribers)) {
            try {
                sub.onEvent(ev)
            } catch {
                // ignore broken client write
            }
        }
    }

    private emitStatus(force = false): void {
        const now = Date.now()
        if (!force && now - this.lastStatusBroadcastAt < STATUS_BROADCAST_INTERVAL_MS) {
            return
        }
        this.lastStatusBroadcastAt = now
        this.emitSse({
            event: 'status',
            data: this.getScanStatus(),
        })
    }

    private emitLog(level: ScanLogLevel, message: string, filePath?: string): void {
        const entry: ScanLogEntry = {
            id: ++this.logSeq,
            scanId: this.status.scanId || 'system',
            ts: Date.now(),
            level,
            phase: this.status.phase,
            message,
            ...(filePath ? { path: filePath } : {}),
        }
        this.logBuffer.push(entry)
        if (this.logBuffer.length > MAX_LOG_BUFFER) {
            this.logBuffer.splice(0, this.logBuffer.length - MAX_LOG_BUFFER)
        }
        this.emitSse({
            event: 'log',
            id: entry.id,
            data: entry,
        })
    }

    getScanSnapshot(afterId = 0, clientScanId?: string): ScanSnapshot {
        const normalizedAfterId = Number.isFinite(afterId) && afterId > 0 ? Math.floor(afterId) : 0
        const scanChanged = Boolean(clientScanId && this.status.scanId && clientScanId !== this.status.scanId)
        const reset = normalizedAfterId <= 0 || normalizedAfterId > this.logSeq || scanChanged

        if (reset) {
            return {
                status: this.getScanStatus(),
                logs: this.logBuffer.slice(),
                reset: true,
                truncated: false,
                latestLogId: this.logSeq,
            }
        }

        const logs = this.logBuffer.filter(item => item.id > normalizedAfterId)
        const truncated = this.logBuffer.length > 0 && this.logBuffer[0].id > normalizedAfterId + 1
        return {
            status: this.getScanStatus(),
            logs,
            reset: false,
            truncated,
            latestLogId: this.logSeq,
        }
    }

    subscribeScanEvents(subscriber: { onEvent: (ev: ScanSseEvent) => void; onClose: () => void }): () => void {
        this.sseSubscribers.add(subscriber)
        return () => {
            this.sseSubscribers.delete(subscriber)
        }
    }

    closeSseClients(): void {
        const clients = Array.from(this.sseSubscribers)
        this.sseSubscribers.clear()
        for (const client of clients) {
            try {
                client.onClose()
            } catch {
                // ignore close errors
            }
        }
    }

    private pushStatusError(filePath: string, error: string) {
        if (this.status.errors.length >= MAX_STATUS_ERRORS) {
            this.status.errors.shift()
        }
        this.status.errors.push({ path: filePath, error })
    }

    getScanStatus(): ScanStatus {
        return {
            ...this.status,
            waiting: this.scanningQueue.slice(-10),
            errors: this.status.errors.slice(-20),
        }
    }

    stopScan(): void {
        if (this.abortController) {
            this.abortController.abort()
        }
        for (const worker of Array.from(this.activeWorkers)) {
            this.activeWorkers.delete(worker)
            void worker.terminate().catch(() => {})
        }
        this.isScanning = false
        this.status.isScanning = false
        this.status.phase = 'idle'
    }

    async previewPrune(config?: { musicDir?: string; dirConcurrency?: number }): Promise<PrunePreview> {
        const musicDir = config?.musicDir || MUSIC_DIR
        const dirConcurrency = clampInt(config?.dirConcurrency, DEFAULT_DIR_CONCURRENCY, 1, 32)
        const extraIgnore = getExtraIgnoreNames()
        const [existingMap, scanResult] = await Promise.all([
            libraryModel.getAllPathMeta(),
            scanDirectoryTree(musicDir, { dirConcurrency, extraIgnore }),
        ])
        const discoveredSet = new Set(scanResult.musicFiles)
        const { toRemove, counts, skippedReason } = computePruneCandidates(existingMap, discoveredSet, {
            musicDir,
            extraIgnore,
            rootReadable: scanResult.rootReadable,
            dirErrorsCount: scanResult.errors.length,
            pruneMissing: true,
        })
        const samples: string[] = []
        for (const existingPath of toRemove.keys()) {
            if (samples.length >= MAX_PRUNE_PREVIEW_SAMPLES) break
            samples.push(formatDisplayPath(existingPath, musicDir))
        }
        return {
            missing: counts.missing,
            ignored: counts.ignored,
            corrupt: counts.corrupt,
            total: toRemove.size,
            discovered: scanResult.musicFiles.length,
            ...(skippedReason ? { skippedReason } : {}),
            samples,
        }
    }

    async runScan(config: ScanConfig = {}): Promise<ScanStatus> {
        if (this.activeScanPromise) {
            return this.activeScanPromise
        }
        this.activeScanPromise = this.executeScan(config).finally(() => {
            this.activeScanPromise = null
        })
        return this.activeScanPromise
    }

    private async executeScan(config: ScanConfig): Promise<ScanStatus> {
        const {
            skipExist = true,
            skipDeleted = true,
            checkModified = true,
            pruneMissing = false,
            pruneOnly = false,
        } = config
        const effectivePruneMissing = pruneOnly ? true : pruneMissing
        const effectiveCheckModified = pruneOnly ? false : checkModified
        const dirConcurrency = clampInt(config.dirConcurrency, DEFAULT_DIR_CONCURRENCY, 1, 32)
        const statConcurrency = clampInt(config.statConcurrency, DEFAULT_STAT_CONCURRENCY, 1, 64)
        const musicDir = config.musicDir || MUSIC_DIR
        const startTime = Date.now()
        const scanId = `${startTime}-${++this.scanSeq}`
        const abortController = new AbortController()
        this.abortController = abortController
        const { signal } = abortController
        const extraIgnore = getExtraIgnoreNames()

        this.isScanning = true
        this.scanningQueue = []
        this.finishCount = 0
        this.logBuffer = []
        this.status = {
            ...createInitialStatus(),
            scanId,
            isScanning: true,
            phase: 'discovering',
            startedAt: startTime,
            lastFinishedAt: this.status.lastFinishedAt,
            lastDurationMs: this.status.lastDurationMs,
        }
        this.emitStatus(true)
        this.emitLog(
            'info',
            `Scan started (root=${musicDir}, pruneOnly=${pruneOnly}, pruneMissing=${effectivePruneMissing}, checkModified=${effectiveCheckModified}, dirConcurrency=${dirConcurrency}, statConcurrency=${statConcurrency})`,
        )

        let wroteLibrary = false
        let wroteAlbums = false

        try {
            const [, existingMap, deletedSet, knownAlbumCovers] = await Promise.all([
                artistUtil.ready,
                libraryModel.getAllPathMeta(),
                libraryModel.getAllDeletedPaths(),
                loadKnownAlbumCovers(),
            ])

            const { musicFiles, dirCovers, artistCovers, errors: dirErrors, rootReadable } = await scanDirectoryTree(musicDir, {
                dirConcurrency,
                extraIgnore,
                signal,
            })

            this.status.discovered = musicFiles.length
            for (const err of dirErrors) {
                this.pushStatusError(err.path, err.error)
                this.emitLog('warn', `Directory error: ${err.error}`, formatDisplayPath(err.path, musicDir))
            }
            this.emitLog(
                rootReadable ? 'info' : 'error',
                `Discovery complete: ${musicFiles.length} audio files found, ${dirErrors.length} errors (rootReadable=${rootReadable})`,
            )
            this.emitStatus(true)

            if (signal.aborted) {
                this.emitLog('warn', 'Scan aborted during discovery')
                return this.getScanStatus()
            }

            const discoveredSet = new Set(musicFiles)

            // Prune ignored (e.g. macOS ._*), corrupt empty-ID ghost records, and missing tracks BEFORE parsing
            // so cleanup completes immediately even on large libraries.
            if (!signal.aborted) {
                const { toRemove, skippedReason } = computePruneCandidates(existingMap, discoveredSet, {
                    musicDir,
                    extraIgnore,
                    rootReadable,
                    dirErrorsCount: dirErrors.length,
                    pruneMissing: effectivePruneMissing,
                })
                if (skippedReason) {
                    this.status.skippedPruneReason = skippedReason
                    this.emitLog('warn', skippedReason)
                    this.emitStatus(true)
                }

                const corruptNoPathRemoved = await libraryModel.deleteCorruptEmptyIdWithoutPath()
                if (corruptNoPathRemoved > 0) {
                    this.status.pruned += corruptNoPathRemoved
                    wroteLibrary = true
                    this.emitLog('info', `Pruned ${corruptNoPathRemoved} corrupt records with empty id and path`)
                }

                if (toRemove.size > 0) {
                    this.status.phase = 'pruning'
                    this.emitStatus(true)
                    let ignoredPruned = 0
                    let missingPruned = 0
                    let corruptPruned = 0
                    const logPruneDetails = toRemove.size <= DETAILED_LOG_THRESHOLD

                    const idsToDelete: string[] = []
                    const pathsWithoutIdToDelete: string[] = []
                    const albumRemovals = new Map<string, Set<string>>()
                    const pathsForLyricCleanup: string[] = []

                    for (const [existingPath, info] of toRemove.entries()) {
                        if (signal.aborted) break
                        const trimmedId = info.id && info.id.trim()
                        if (trimmedId) {
                            idsToDelete.push(trimmedId)
                        } else {
                            pathsWithoutIdToDelete.push(existingPath)
                        }
                        existingMap.delete(existingPath)
                        if (info.reason === 'ignored') ignoredPruned++
                        else if (info.reason === 'corrupt') corruptPruned++
                        else missingPruned++
                        if (info.albumId && trimmedId) {
                            let set = albumRemovals.get(info.albumId)
                            if (!set) {
                                set = new Set<string>()
                                albumRemovals.set(info.albumId, set)
                            }
                            set.add(trimmedId)
                        }
                        pathsForLyricCleanup.push(existingPath)
                        if (logPruneDetails) {
                            this.emitLog(
                                'info',
                                `Pruned (${info.reason})`,
                                formatDisplayPath(existingPath, musicDir),
                            )
                        }
                    }

                    const [deletedByIdCount, deletedByPathCount] = await Promise.all([
                        libraryModel.deleteByIds(idsToDelete),
                        libraryModel.deleteByPaths(pathsWithoutIdToDelete),
                    ])
                    const totalDeleted = deletedByIdCount + deletedByPathCount
                    if (totalDeleted > 0) {
                        this.status.pruned += totalDeleted
                        wroteLibrary = true
                    }

                    const updatedAlbumsCount = await albumModel.bulkRemoveMusicFromAlbums(albumRemovals)
                    if (updatedAlbumsCount > 0) wroteAlbums = true

                    if (pathsForLyricCleanup.length > 0 && !signal.aborted) {
                        let lyricCursor = 0
                        const lyricWorker = async () => {
                            while (!signal.aborted) {
                                const idx = lyricCursor++
                                if (idx >= pathsForLyricCleanup.length) return
                                await deleteCachedLyric(pathsForLyricCleanup[idx]).catch(() => false)
                            }
                        }
                        await Promise.all(
                            Array.from(
                                { length: Math.min(LYRIC_DELETE_CONCURRENCY, pathsForLyricCleanup.length) },
                                () => lyricWorker(),
                            ),
                        )
                    }

                    const removedAlbums = await albumModel.deleteEmptyAlbums()
                    if (removedAlbums > 0) wroteAlbums = true
                    this.emitLog(
                        'info',
                        `Pruned ${this.status.pruned} tracks (ignored=${ignoredPruned}, missing=${missingPruned}, corrupt=${corruptPruned}, emptyAlbums=${removedAlbums})`,
                    )
                    this.emitStatus(true)
                }
            }

            if (pruneOnly) {
                this.status.queued = 0
                this.status.skipped = musicFiles.length
                this.emitLog('info', `Fast prune-only mode complete (${musicFiles.length} files skipped without stat/parse)`)
            } else {
                const queueItems: ScanQueueItem[] = []
                const existingToCheck: Array<{ musicPath: string; existing: { id: string; size: number; mtimeMs?: number; albumId?: string; path: string } }> = []

                for (const musicPath of musicFiles) {
                    if (signal.aborted) break
                    if (skipDeleted && deletedSet.has(musicPath)) {
                        this.status.skipped++
                        continue
                    }
                    const existing = existingMap.get(musicPath)
                    if (skipExist && existing && existing.id && existing.id.trim()) {
                        if (!effectiveCheckModified) {
                            this.status.skipped++
                            continue
                        }
                        existingToCheck.push({ musicPath, existing })
                        continue
                    }
                    queueItems.push({
                        musicPath,
                        fallbackCoverPath: dirCovers.get(path.dirname(musicPath)),
                        existingId: existing?.id || undefined,
                        existingAlbumId: existing?.albumId,
                    })
                }

                if (existingToCheck.length > 0 && !signal.aborted) {
                    let cursor = 0
                    const checkRunner = async () => {
                        while (!signal.aborted) {
                            const idx = cursor++
                            if (idx >= existingToCheck.length) return
                            const { musicPath, existing } = existingToCheck[idx]
                            try {
                                const st = await fs.stat(musicPath)
                                const sameSize = st.size === existing.size
                                const sameMtime = existing.mtimeMs === undefined
                                    ? true
                                    : Math.floor(st.mtimeMs) === Math.floor(existing.mtimeMs)
                                if (sameSize && sameMtime) {
                                    this.status.skipped++
                                } else {
                                    queueItems.push({
                                        musicPath,
                                        fallbackCoverPath: dirCovers.get(path.dirname(musicPath)),
                                        stat: { size: st.size, mtimeMs: st.mtimeMs },
                                        existingId: existing.id,
                                        existingAlbumId: existing.albumId,
                                    })
                                }
                            } catch (err: any) {
                                this.status.failed++
                                const msg = err?.message || String(err)
                                this.pushStatusError(musicPath, msg)
                                this.emitLog('error', `Stat failed: ${msg}`, formatDisplayPath(musicPath, musicDir))
                            }
                        }
                    }
                    const runners = Array.from(
                        { length: Math.min(statConcurrency, existingToCheck.length) },
                        () => checkRunner(),
                    )
                    await Promise.all(runners)
                }

                if (signal.aborted) {
                    this.emitLog('warn', 'Scan aborted before parsing')
                    return this.getScanStatus()
                }

                this.scanningQueue = queueItems.map(item => item.musicPath)
                this.status.queued = queueItems.length
                this.status.phase = 'parsing'
                const logDetailed = queueItems.length <= DETAILED_LOG_THRESHOLD
                this.emitStatus(true)
                this.emitLog('info', `Queued ${queueItems.length} files for parsing (${this.status.skipped} skipped)`)

                let pendingBatch: PendingPersistItem[] = []
                let flushChain: Promise<void> = Promise.resolve()
                let inFlightFlushes = 0
                let onFlushDrained: (() => void) | null = null
                const MAX_IN_FLIGHT_FLUSHES = 2

                const persistItems = async (items: PendingPersistItem[]) => {
                    if (items.length === 0) return
                    for (const item of items) {
                        if (item.existingId && item.existingId !== item.music.id) {
                            await Promise.all([
                                albumModel.replaceMusicId(item.existingId, item.music.id, item.existingAlbumId),
                                playlistModel.replaceMusicId(item.existingId, item.music.id),
                            ])
                        }
                    }

                    const albumMap = await albumController.updateAlbumsBatch(items.map(i => ({ music: i.music })), musicDir)
                    for (const item of items) {
                        const computedAlbumId = getAlbumId(item.music, musicDir)
                        const resolvedAlbumId = albumMap.get(computedAlbumId)?.albumId ?? computedAlbumId
                        item.music.albumId = resolvedAlbumId
                        if (item.music.coverUrl) {
                            knownAlbumCovers.add(resolvedAlbumId)
                        }
                    }

                    const { added, updated } = await libraryModel.bulkUpsert(items.map(i => i.music))
                    this.status.added += added
                    this.status.updated += updated
                    if (added > 0 || updated > 0) {
                        wroteLibrary = true
                    }
                    if (albumMap.size > 0) {
                        wroteAlbums = true
                    }

                    for (const item of items) {
                        if (item.music.artist) {
                            artistUtil.insertArtist({ name: item.music.artist }, { deferSave: true })
                        }
                    }

                    if (logDetailed) {
                        for (const item of items) {
                            const action = item.existingId ? 'Updated' : 'Added'
                            this.emitLog('info', `${action}: ${item.music.title}`, formatDisplayPath(item.music.path, musicDir))
                        }
                    } else {
                        this.emitLog(
                            'info',
                            `Batch saved: +${added} ~${updated} (progress ${this.status.processed}/${this.status.queued})`,
                        )
                    }
                    this.emitStatus(false)
                }

                const enqueueFlush = (force = false) => {
                    if (pendingBatch.length === 0) return
                    if (!force && pendingBatch.length < BATCH_SIZE) return
                    const chunk = pendingBatch
                    pendingBatch = []
                    inFlightFlushes++
                    flushChain = flushChain.then(
                        () => persistItems(chunk),
                        () => persistItems(chunk),
                    ).catch(err => {
                        const msg = err?.message || String(err)
                        console.error('[scan] failed to flush batch:', err)
                        this.pushStatusError('batch', msg)
                        this.emitLog('error', `Batch flush failed: ${msg}`)
                    }).finally(() => {
                        inFlightFlushes = Math.max(0, inFlightFlushes - 1)
                        if (inFlightFlushes < MAX_IN_FLIGHT_FLUSHES) {
                            onFlushDrained?.()
                        }
                    })
                }

                const runSerialItems = async (items: ScanQueueItem[]) => {
                    while (items.length > 0 && !signal.aborted) {
                        const item = items.pop()!
                        this.scanningQueue.pop()
                        try {
                            const music = await getMusicData(item.musicPath, {
                                extractCover: true,
                                fallbackCoverPath: item.fallbackCoverPath,
                                knownAlbumCovers,
                                stat: item.stat,
                                musicDir,
                            })
                            pendingBatch.push({
                                music,
                                existingId: item.existingId,
                                existingAlbumId: item.existingAlbumId,
                            })
                            if (pendingBatch.length >= BATCH_SIZE) {
                                enqueueFlush(true)
                                await flushChain
                            }
                        } catch (err: any) {
                            this.status.failed++
                            const msg = err?.message || String(err)
                            this.pushStatusError(item.musicPath, msg)
                            this.emitLog('error', `Parse failed: ${msg}`, formatDisplayPath(item.musicPath, musicDir))
                        } finally {
                            this.finishCount++
                            this.status.processed++
                            this.emitStatus(false)
                        }
                        await new Promise<void>(resolve => setImmediate(resolve))
                    }
                }

                const requestedWorkers = config.workerCount ?? computeScanWorkerCount()
                const getMusicMetaScript = path.resolve('dist/getMusicMeta.js')
                const canUseWorkers = process.env.NODE_ENV !== 'test'
                    && requestedWorkers >= 1
                    && queueItems.length > 0
                    && existsSync(getMusicMetaScript)

                if (!canUseWorkers) {
                    this.status.workerCount = 1
                    this.emitStatus(true)
                    if (queueItems.length > 0) {
                        this.emitLog('info', 'Parsing in-process (1 worker)')
                    }
                    await runSerialItems(queueItems)
                } else {
                    const workerCount = Math.min(requestedWorkers, queueItems.length)
                    this.status.workerCount = workerCount
                    this.emitStatus(true)
                    this.emitLog('info', `Parsing with ${workerCount} worker threads`)
                    const remaining = await this.parseWithWorkerPool(
                        queueItems,
                        workerCount,
                        getMusicMetaScript,
                        musicDir,
                        knownAlbumCovers,
                        signal,
                        (item, music) => {
                            pendingBatch.push({
                                music,
                                existingId: item.existingId,
                                existingAlbumId: item.existingAlbumId,
                            })
                            enqueueFlush(false)
                        },
                        {
                            shouldPause: () => inFlightFlushes >= MAX_IN_FLIGHT_FLUSHES,
                            setOnResume: (cb) => { onFlushDrained = cb },
                        },
                    )
                    onFlushDrained = null
                    if (remaining.length > 0 && !signal.aborted) {
                        console.warn(`[scan] falling back to in-process parsing for ${remaining.length} remaining tracks`)
                        this.emitLog('warn', `Falling back to in-process parsing for ${remaining.length} remaining tracks`)
                        await runSerialItems(remaining)
                    }
                }

                enqueueFlush(true)
                await flushChain
            }

            if (!signal.aborted) {
                if (wroteLibrary || wroteAlbums) {
                    this.status.phase = 'compacting'
                    this.emitStatus(true)
                    const rebuildStats = await artistUtil.rebuildFromLibrary({ dirArtistCovers: artistCovers })
                    artistCoverFetcher.enqueueMissing(await artistUtil.getArtists())
                    if (wroteLibrary) {
                        await libraryModel.compactDatafile()
                    }
                    if (wroteAlbums) {
                        await albumModel.compactDatafile()
                    }
                    this.emitLog(
                        'info',
                        `Compacted database files and rebuilt artists (${rebuildStats.total} active, ${rebuildStats.pruned} pruned)`,
                    )
                } else {
                    this.emitLog('info', 'No library changes detected; skipped artist rebuild and compaction')
                }
            }
        } catch (err: any) {
            const msg = err?.message || String(err)
            console.error('[scan] unexpected scan failure:', err)
            this.pushStatusError(musicDir, msg)
            this.emitLog('error', `Unexpected scan failure: ${msg}`, musicDir)
        } finally {
            for (const worker of Array.from(this.activeWorkers)) {
                this.activeWorkers.delete(worker)
                void worker.terminate().catch(() => {})
            }
            if (this.abortController === abortController) {
                this.abortController = null
            }
            const finishedAt = Date.now()
            this.status.isScanning = false
            this.status.phase = 'idle'
            this.status.lastFinishedAt = finishedAt
            this.status.lastDurationMs = finishedAt - startTime
            this.isScanning = false
            this.scanningQueue = []

            const summary = `Scan finished: workers=${this.status.workerCount} discovered=${this.status.discovered} added=${this.status.added} updated=${this.status.updated} skipped=${this.status.skipped} pruned=${this.status.pruned} failed=${this.status.failed} time=${((finishedAt - startTime) / 1000).toFixed(2)}s`
            console.log(summary)
            this.emitLog(signal.aborted ? 'warn' : 'info', signal.aborted ? `Aborted - ${summary}` : summary)
            this.emitStatus(true)
            this.emitSse({
                event: 'done',
                data: this.getScanStatus(),
            })
        }

        return this.getScanStatus()
    }

    private parseWithWorkerPool(
        queueItems: ScanQueueItem[],
        workerCount: number,
        workerScript: string,
        musicDir: string,
        knownAlbumCovers: Set<string>,
        signal: AbortSignal,
        onResult: (item: ScanQueueItem, music: Music) => void,
        backpressure?: {
            shouldPause: () => boolean;
            setOnResume: (cb: (() => void) | null) => void;
        },
    ): Promise<ScanQueueItem[]> {
        return new Promise(resolve => {
            interface Slot {
                worker: Worker | null;
                restarts: number;
                dead: boolean;
                current: {
                    taskId: number;
                    item: ScanQueueItem;
                    timer: NodeJS.Timeout;
                } | null;
            }

            let nextTaskId = 1
            let settled = false
            const pending = queueItems
            const slots: Slot[] = Array.from({ length: workerCount }, () => ({
                worker: null,
                restarts: 0,
                dead: false,
                current: null,
            }))

            const cleanupAndResolve = (leftover: ScanQueueItem[]) => {
                if (settled) return
                settled = true
                backpressure?.setOnResume(null)
                signal.removeEventListener('abort', onAbort)
                for (const slot of slots) {
                    if (slot.current) {
                        clearTimeout(slot.current.timer)
                        slot.current = null
                    }
                    if (slot.worker) {
                        const w = slot.worker
                        slot.worker = null
                        this.activeWorkers.delete(w)
                        w.removeAllListeners()
                        void w.terminate().catch(() => {})
                    }
                }
                resolve(leftover)
            }

            const onAbort = () => {
                cleanupAndResolve([])
            }
            signal.addEventListener('abort', onAbort, { once: true })

            const checkDone = () => {
                if (settled) return
                const anyBusy = slots.some(s => s.current !== null)
                const anyAlive = slots.some(s => !s.dead && s.worker !== null)
                if (pending.length === 0 && !anyBusy) {
                    cleanupAndResolve([])
                    return
                }
                if (!anyAlive && !anyBusy) {
                    cleanupAndResolve(pending.splice(0))
                }
            }

            const handleSlotFailure = (slot: Slot, idx: number, reason: string, timedOutTask?: { taskId: number; item: ScanQueueItem }) => {
                if (settled) return
                const active = timedOutTask ?? slot.current
                if (slot.current && (!timedOutTask || slot.current.taskId === timedOutTask.taskId)) {
                    clearTimeout(slot.current.timer)
                    slot.current = null
                }
                if (slot.worker) {
                    const old = slot.worker
                    slot.worker = null
                    this.activeWorkers.delete(old)
                    old.removeAllListeners()
                    void old.terminate().catch(() => {})
                }
                if (active) {
                    this.status.failed++
                    this.finishCount++
                    this.status.processed++
                    this.pushStatusError(active.item.musicPath, reason)
                    this.emitLog('error', reason, formatDisplayPath(active.item.musicPath, musicDir))
                    this.emitStatus(false)
                }

                if (pending.length > 0 && slot.restarts < MAX_WORKER_RESTARTS && !signal.aborted) {
                    slot.restarts++
                    this.emitLog('warn', `Restarting worker ${idx} (attempt ${slot.restarts}/${MAX_WORKER_RESTARTS})`)
                    spawnSlot(slot, idx)
                    dispatch(slot, idx)
                } else {
                    slot.dead = true
                    checkDone()
                }
            }

            const dispatch = (slot: Slot, idx: number) => {
                if (settled || signal.aborted || !slot.worker || slot.current || slot.dead) {
                    return
                }
                if (backpressure?.shouldPause()) {
                    return
                }
                if (pending.length === 0) {
                    checkDone()
                    return
                }
                const item = pending.pop()!
                this.scanningQueue.pop()
                const taskId = nextTaskId++
                const albumId = getAlbumId({ path: item.musicPath } as Music, musicDir)
                const extractCover = !knownAlbumCovers.has(albumId)

                const timer = setTimeout(() => {
                    const current = slot.current
                    if (!current || current.taskId !== taskId) return
                    handleSlotFailure(slot, idx, `worker timeout after ${WORKER_TASK_TIMEOUT_MS}ms`, current)
                }, WORKER_TASK_TIMEOUT_MS)
                timer.unref?.()

                slot.current = { taskId, item, timer }
                const payload: GetMusicMetaTask = {
                    taskId,
                    musicPath: item.musicPath,
                    extractCover,
                    fallbackCoverPath: item.fallbackCoverPath,
                    musicDir,
                }
                try {
                    slot.worker.postMessage(payload)
                } catch (err: any) {
                    handleSlotFailure(slot, idx, err?.message || String(err), slot.current)
                }
            }

            const spawnSlot = (slot: Slot, idx: number) => {
                try {
                    const worker = new Worker(workerScript, {
                        resourceLimits: {
                            maxOldGenerationSizeMb: WORKER_MAX_OLD_GEN_MB,
                        },
                    })
                    slot.worker = worker
                    this.activeWorkers.add(worker)

                    worker.on('message', (msg: GetMusicMetaResult) => {
                        if (settled) return
                        const current = slot.current
                        if (!current || msg?.taskId !== current.taskId) {
                            return
                        }
                        clearTimeout(current.timer)
                        slot.current = null

                        if (msg.ok && msg.music) {
                            const albumId = getAlbumId(msg.music, musicDir)
                            if (msg.music.coverUrl) {
                                knownAlbumCovers.add(albumId)
                            } else if (knownAlbumCovers.has(albumId)) {
                                msg.music.coverUrl = path.join(COVER_DIR, `${albumId}.jpg`)
                            }
                            onResult(current.item, msg.music)
                        } else {
                            this.status.failed++
                            const errMsg = msg?.error || 'failed to parse metadata'
                            this.pushStatusError(current.item.musicPath, errMsg)
                            this.emitLog('error', `Parse failed: ${errMsg}`, formatDisplayPath(current.item.musicPath, musicDir))
                        }
                        this.finishCount++
                        this.status.processed++
                        this.emitStatus(false)
                        dispatch(slot, idx)
                    })

                    worker.on('error', (err) => {
                        handleSlotFailure(slot, idx, `worker error: ${err.message}`)
                    })
                    worker.on('exit', (code) => {
                        if (slot.worker !== worker) return
                        handleSlotFailure(slot, idx, `worker exited with code ${code}`)
                    })
                } catch (err: any) {
                    console.warn(`[scan] failed to spawn worker ${idx}:`, err?.message || err)
                    slot.dead = true
                }
            }

            backpressure?.setOnResume(() => {
                if (settled || signal.aborted) return
                for (let i = 0; i < slots.length; i++) {
                    dispatch(slots[i], i)
                }
            })

            for (let i = 0; i < slots.length; i++) {
                spawnSlot(slots[i], i)
                dispatch(slots[i], i)
            }
            checkDone()
        })
    }

    async scan(config: ScanConfig = {}): Promise<[scanning: string[], finishCount: number]> {
        if (!this.activeScanPromise) {
            void this.runScan(config)
        }
        return [this.scanningQueue.slice(-10), this.finishCount]
    }

    async getMusicList(pageNum = 0, limit?: number): Promise<Music[]> {
        const music = await libraryModel.getMusicList(pageNum, limit)
        return music.map(item => excludeProps(item, ['path', '_id']))
    }

    async getMusic(id: string, config?: {
        needStream: boolean;
    }) {
        const { needStream = true } = config || {}
        const music = await libraryModel.getMusic(id)
        const result: any = {}
        if (music) {
            result.music = excludeProps(music, ['_id'])
            result.size = music.size
            if (needStream) {
                const stream = createReadStream(music.path)
                const close = () => { stream.close() }
                stream.on('error', close)
                stream.on('end', close)
                result.stream = stream
            }
            return result
        }
        return null
    }

    private withMetaUpdateLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
        const prev = this.metaUpdateLocks.get(key) ?? Promise.resolve()
        const next = prev.then(fn, fn)
        const cleanup = () => {
            if (this.metaUpdateLocks.get(key) === tracked) {
                this.metaUpdateLocks.delete(key)
            }
        }
        const tracked = next.then(cleanup, cleanup)
        this.metaUpdateLocks.set(key, tracked)
        return next
    }

    async updateMeta(musicId: string, info: Record<string, any>) {
        return this.withMetaUpdateLock(`id:${musicId}`, async () => {
            const {
                title, artist, album, year, genre, trackNumber,
            } = info || {}
            const tags = filterExistProps({
                title, artist, album, year, genre, trackNumber
            })
            const music = await libraryModel.getMusic(musicId)
            if (!music?.path) {
                return false
            }
            return this.withMetaUpdateLock(`path:${music.path}`, async () => {
                const latest = await libraryModel.getMusic(musicId)
                if (!latest?.path) {
                    return false
                }
                const needUpdateId3 = Object.keys(tags).some(k => tags[k] !== (latest as any)[k])
                const isSuccess = needUpdateId3 ? await updateMusicID3(latest.path, tags) : true
                if (isSuccess) {
                    const musicMeta = needUpdateId3 ? await getMusicData(latest.path, { extractCover: true }) : latest
                    const idChanged = musicMeta.id !== musicId
                    if (idChanged) {
                        await Promise.all([
                            albumModel.replaceMusicId(musicId, musicMeta.id, latest.albumId),
                            playlistModel.replaceMusicId(musicId, musicMeta.id),
                            trackSemanticsModel.replaceMusicId(musicId, musicMeta.id),
                        ])
                    }
                    await albumController.updateAlbumBy({ music: musicMeta })
                    const updatedResult = await libraryModel.updateMusic(musicMeta, { prevId: musicId })
                    await artistUtil.rebuildFromLibrary().catch(() => {})
                    return updatedResult
                }
                return isSuccess
            })
        })
    }

    async searchMusic(
        keyword: string,
        conf: {
            pageNum: number;
            limit?: number;
        }) {
        const { pageNum, limit } = conf
        let musicList: Music[] = []
        try {
            musicList = await libraryModel.getMusicBy({ keyword }, pageNum, limit)
        } catch {
            musicList = []
        }
        if (musicList.length === 0) {
            try {
                musicList = await libraryModel.getMusicBy({ title: keyword }, pageNum, limit)
            } catch {
                musicList = []
            }
        }
        return musicList.map(item => excludeProps(item, ['path', '_id']))
    }

    async deleteMusic(id: string) {
        const music = await libraryModel.getMusic(id)
        const deleteNumber = await libraryModel.deleteMusic(id)
        if (deleteNumber > 0) {
            if (music) {
                await Promise.all([
                    music.albumId ? albumModel.removeMusicFromAlbum(music.albumId, id) : Promise.resolve(false),
                    playlistModel.removeMusicFromAllPlaylists(id),
                    music.path ? deleteCachedLyric(music.path).catch(() => false) : Promise.resolve(false),
                ])
                await artistUtil.rebuildFromLibrary().catch(() => {})
            }
            return RESP_STATE.success
        }
        return RESP_STATE.alreadyDone
    }
}

const library = new Library()

export { library }
