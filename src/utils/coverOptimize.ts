import crypto from 'crypto'
import { spawn, type ChildProcess } from 'child_process'
import type { Stats } from 'fs'
import fs from 'fs/promises'
import path from 'path'
import { COVER_CACHE_DIR } from './path'
import { parseImageDimensions, type DetectedImageFormat, type ImageDimensions } from './imageDimensions'

export const COVER_MAX_DIMENSION = 500
export const COVER_MAX_BYTES = 200 * 1024
export const COVER_QUALITY_STEPS = [4, 8, 14, 20, 28] as const
const COVER_TRANSCODE_TIMEOUT_MS = 30_000
const KILL_GRACE_MS = 2_000
const CACHE_MTIME_SKEW_TOLERANCE_MS = 1_000
const MAX_CONCURRENT_COVER_TRANSCODES = 2
const MAX_SMALL_COVER_MEMO = 1000

export type CoverCacheStatus = 'hit' | 'miss' | 'passthrough' | 'raw' | 'fallback'

export interface ResolvedCoverFile {
    filePath: string;
    stat: Stats;
    contentType: string;
    cacheStatus: CoverCacheStatus;
}

export interface CoverOptimizeLimits {
    maxDimension?: number;
    maxBytes?: number;
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
}

const IMAGE_MIME_BY_FORMAT: Record<DetectedImageFormat, string> = {
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    gif: 'image/gif',
}

export const isRawCoverQuery = (queryValue: unknown): boolean => {
    const raw = Array.isArray(queryValue) ? queryValue[0] : queryValue
    if (raw === undefined || raw === null) return false
    const normalized = String(raw).trim().toLowerCase()
    return normalized === '1' || normalized === 'true' || normalized === 'on' || normalized === 'raw' || normalized === 'original'
}

export const shouldOptimizeCover = (
    sizeBytes: number,
    dimensions: Pick<ImageDimensions, 'width' | 'height'> | null,
    limits?: CoverOptimizeLimits,
): boolean => {
    const maxDimension = limits?.maxDimension ?? COVER_MAX_DIMENSION
    const maxBytes = limits?.maxBytes ?? COVER_MAX_BYTES
    if (Number.isFinite(sizeBytes) && sizeBytes > maxBytes) {
        return true
    }
    if (dimensions && (dimensions.width > maxDimension || dimensions.height > maxDimension)) {
        return true
    }
    return false
}

export const getCoverCachePath = (
    sourcePath: string,
    cacheDir: string = COVER_CACHE_DIR,
): string => {
    const resolvedSource = path.resolve(sourcePath)
    const resolvedCacheDir = path.resolve(cacheDir)
    const hash = crypto.createHash('sha256').update(resolvedSource).digest('hex')
    return path.join(resolvedCacheDir, `${hash}.jpg`)
}

export const buildCoverOptimizeArgs = (
    inputPath: string,
    outputPath: string,
    options?: { maxDimension?: number; quality?: number },
): string[] => {
    const maxDim = options?.maxDimension ?? COVER_MAX_DIMENSION
    const quality = options?.quality ?? COVER_QUALITY_STEPS[0]
    const filter = `scale='min(${maxDim},iw)':'min(${maxDim},ih)':force_original_aspect_ratio=decrease,format=yuvj420p`
    return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-vf',
        filter,
        '-frames:v',
        '1',
        '-c:v',
        'mjpeg',
        '-q:v',
        String(quality),
        '-f',
        'mjpeg',
        outputPath,
    ]
}

export const getImageContentType = (
    filePath: string,
    detectedFormat?: DetectedImageFormat,
): string => {
    if (detectedFormat) {
        return IMAGE_MIME_BY_FORMAT[detectedFormat]
    }
    const ext = path.extname(filePath).toLowerCase()
    return IMAGE_MIME_BY_EXT[ext] || 'image/jpeg'
}

export const getValidCachedCoverStat = async (
    cachePath: string,
    sourceMtimeMs: number,
): Promise<Stats | null> => {
    try {
        const stat = await fs.stat(cachePath)
        if (!stat.isFile() || stat.size <= 0) return null
        if (Number.isFinite(sourceMtimeMs) && stat.mtimeMs + CACHE_MTIME_SKEW_TOLERANCE_MS < sourceMtimeMs) {
            return null
        }
        return stat
    } catch {
        return null
    }
}

interface SmallCoverMemoEntry {
    mtimeMs: number;
    size: number;
    contentType: string;
}

const smallCoverMemo = new Map<string, SmallCoverMemoEntry>()
const activeCoverJobs = new Map<string, Promise<string>>()
let runningCoverJobs = 0
const waitingCoverQueue: Array<() => void> = []

const acquireCoverSlot = async (): Promise<void> => {
    if (runningCoverJobs < MAX_CONCURRENT_COVER_TRANSCODES) {
        runningCoverJobs += 1
        return
    }
    await new Promise<void>(resolve => {
        waitingCoverQueue.push(resolve)
    })
    runningCoverJobs += 1
}

const releaseCoverSlot = (): void => {
    runningCoverJobs = Math.max(0, runningCoverJobs - 1)
    const next = waitingCoverQueue.shift()
    if (next) {
        next()
    }
}

const setSmallCoverMemo = (resolvedSource: string, entry: SmallCoverMemoEntry): void => {
    if (smallCoverMemo.has(resolvedSource)) {
        smallCoverMemo.delete(resolvedSource)
    }
    smallCoverMemo.set(resolvedSource, entry)
    while (smallCoverMemo.size > MAX_SMALL_COVER_MEMO) {
        const oldestKey = smallCoverMemo.keys().next().value
        if (oldestKey === undefined) break
        smallCoverMemo.delete(oldestKey)
    }
}

const safeUnlink = async (filePath: string): Promise<void> => {
    try {
        await fs.unlink(filePath)
    } catch {}
}

const killChildGracefully = (child: ChildProcess): void => {
    if (child.killed || child.exitCode !== null) return
    try {
        child.kill('SIGTERM')
    } catch {
        return
    }
    const timer = setTimeout(() => {
        if (!child.killed && child.exitCode === null) {
            try {
                child.kill('SIGKILL')
            } catch {}
        }
    }, KILL_GRACE_MS)
    if (typeof timer.unref === 'function') {
        timer.unref()
    }
}

const runFfmpegCoverEncode = (args: string[], sourcePath: string): Promise<void> => {
    return new Promise<void>((resolve, reject) => {
        const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] })
        let stderr = ''
        const timer = setTimeout(() => {
            killChildGracefully(child)
            reject(new Error(`ffmpeg cover optimize timed out for ${sourcePath}`))
        }, COVER_TRANSCODE_TIMEOUT_MS)
        if (typeof timer.unref === 'function') {
            timer.unref()
        }

        child.stderr?.on('data', (chunk) => {
            if (stderr.length < 2048) {
                stderr += chunk.toString('utf8')
            }
        })

        child.once('error', (err) => {
            clearTimeout(timer)
            reject(err)
        })

        child.once('close', (code) => {
            clearTimeout(timer)
            if (code === 0) {
                resolve()
            } else {
                reject(new Error(`ffmpeg cover optimize exited with code ${code}: ${stderr.trim()}`))
            }
        })
    })
}

const encodeCoverWithinLimits = async (
    sourcePath: string,
    cachePath: string,
    limits?: CoverOptimizeLimits,
): Promise<string> => {
    const maxDimension = limits?.maxDimension ?? COVER_MAX_DIMENSION
    const maxBytes = limits?.maxBytes ?? COVER_MAX_BYTES
    const nonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const tmpPath = `${cachePath}.${nonce}.tmp`

    await fs.mkdir(path.dirname(cachePath), { recursive: true })
    try {
        for (const quality of COVER_QUALITY_STEPS) {
            const args = buildCoverOptimizeArgs(sourcePath, tmpPath, { maxDimension, quality })
            await runFfmpegCoverEncode(args, sourcePath)
            const outStat = await fs.stat(tmpPath)
            if (outStat.size > 0 && outStat.size <= maxBytes) {
                break
            }
        }
        await fs.rename(tmpPath, cachePath)
        return cachePath
    } catch (err) {
        await safeUnlink(tmpPath)
        throw err
    }
}

export const ensureOptimizedCover = async (
    sourcePath: string,
    cachePath: string,
    sourceMtimeMs: number,
    limits?: CoverOptimizeLimits,
): Promise<string> => {
    const existing = await getValidCachedCoverStat(cachePath, sourceMtimeMs)
    if (existing) return cachePath

    const inFlight = activeCoverJobs.get(cachePath)
    if (inFlight) {
        return inFlight
    }

    const job = (async (): Promise<string> => {
        await acquireCoverSlot()
        try {
            const rechecked = await getValidCachedCoverStat(cachePath, sourceMtimeMs)
            if (rechecked) return cachePath
            return await encodeCoverWithinLimits(sourcePath, cachePath, limits)
        } finally {
            releaseCoverSlot()
            if (activeCoverJobs.get(cachePath) === job) {
                activeCoverJobs.delete(cachePath)
            }
        }
    })()

    activeCoverJobs.set(cachePath, job)
    return job
}

export const resolveCoverFile = async (
    sourcePath: string,
    options?: {
        raw?: boolean;
        cacheDir?: string;
        maxDimension?: number;
        maxBytes?: number;
    },
): Promise<ResolvedCoverFile | null> => {
    let sourceStat: Stats
    try {
        sourceStat = await fs.stat(sourcePath)
        if (!sourceStat.isFile()) return null
    } catch {
        return null
    }

    if (options?.raw) {
        return {
            filePath: sourcePath,
            stat: sourceStat,
            contentType: getImageContentType(sourcePath),
            cacheStatus: 'raw',
        }
    }

    const resolvedSource = path.resolve(sourcePath)
    const cachePath = getCoverCachePath(resolvedSource, options?.cacheDir)
    const cachedStat = await getValidCachedCoverStat(cachePath, sourceStat.mtimeMs)
    if (cachedStat) {
        return {
            filePath: cachePath,
            stat: cachedStat,
            contentType: 'image/jpeg',
            cacheStatus: 'hit',
        }
    }

    const limits: CoverOptimizeLimits = {
        maxDimension: options?.maxDimension,
        maxBytes: options?.maxBytes,
    }
    const maxBytes = limits.maxBytes ?? COVER_MAX_BYTES

    const memo = smallCoverMemo.get(resolvedSource)
    if (memo && memo.mtimeMs === sourceStat.mtimeMs && memo.size === sourceStat.size && !options?.maxDimension && !options?.maxBytes) {
        return {
            filePath: sourcePath,
            stat: sourceStat,
            contentType: memo.contentType,
            cacheStatus: 'passthrough',
        }
    }

    let needsOptimize = sourceStat.size > maxBytes
    let detectedFormat: DetectedImageFormat | undefined
    if (!needsOptimize) {
        try {
            const buf = await fs.readFile(sourcePath)
            const dims = parseImageDimensions(buf)
            detectedFormat = dims?.format
            needsOptimize = shouldOptimizeCover(sourceStat.size, dims, limits)
        } catch {
            needsOptimize = false
        }
    }

    if (!needsOptimize) {
        const contentType = getImageContentType(sourcePath, detectedFormat)
        if (!options?.maxDimension && !options?.maxBytes) {
            setSmallCoverMemo(resolvedSource, {
                mtimeMs: sourceStat.mtimeMs,
                size: sourceStat.size,
                contentType,
            })
        }
        return {
            filePath: sourcePath,
            stat: sourceStat,
            contentType,
            cacheStatus: 'passthrough',
        }
    }

    try {
        const optimizedPath = await ensureOptimizedCover(resolvedSource, cachePath, sourceStat.mtimeMs, limits)
        const optimizedStat = await fs.stat(optimizedPath)
        return {
            filePath: optimizedPath,
            stat: optimizedStat,
            contentType: 'image/jpeg',
            cacheStatus: 'miss',
        }
    } catch (err) {
        console.warn(`[cover] optimize failed for ${sourcePath}, falling back to original:`, err)
        return {
            filePath: sourcePath,
            stat: sourceStat,
            contentType: getImageContentType(sourcePath),
            cacheStatus: 'fallback',
        }
    }
}

export const clearSmallCoverMemo = (): void => {
    smallCoverMemo.clear()
}
