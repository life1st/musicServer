import crypto from 'crypto'
import { spawn, type ChildProcess } from 'child_process'
import { createWriteStream } from 'fs'
import fs from 'fs/promises'
import path from 'path'
import { PassThrough } from 'stream'
import { MUSIC_DIR, TRANSCODE_CACHE_DIR } from './path'

export const LOSSLESS_EXTENSIONS = new Set([
    '.flac',
    '.wav',
    '.alac',
    '.ape',
    '.aiff',
])

export const VIDEO_CONTAINER_EXTENSIONS = new Set([
    '.mp4',
    '.m4v',
    '.mov',
    '.mkv',
    '.webm',
])

export const TRANSCODE_SIZE_THRESHOLD_BYTES = 20 * 1024 * 1024 // 20 MB
export const TRANSCODE_BITRATE = '320k'
export const TRANSCODE_SAMPLE_RATE = '44100'
export const DEFAULT_MAX_CONCURRENT_TRANSCODES = 2
const TRANSCODE_TIMEOUT_MS = 180_000
const KILL_GRACE_MS = 2_000

export const isTranscodeQueryEnabled = (queryValue: unknown): boolean => {
    const raw = Array.isArray(queryValue) ? queryValue[0] : queryValue
    if (raw === undefined || raw === null) return false
    const normalized = String(raw).trim().toLowerCase()
    return normalized === '1' || normalized === 'true' || normalized === 'on' || normalized === 'mp3'
}

export const shouldTranscodeToMp3 = (
    filePath: string,
    fileSize: number,
    enabled: boolean,
    thresholdBytes: number = TRANSCODE_SIZE_THRESHOLD_BYTES
): boolean => {
    if (!enabled) return false
    if (!filePath || typeof filePath !== 'string') return false
    if (!Number.isFinite(fileSize) || fileSize <= 0) return false
    const ext = path.extname(filePath).toLowerCase()
    if (VIDEO_CONTAINER_EXTENSIONS.has(ext)) return true
    if (fileSize <= thresholdBytes) return false
    return LOSSLESS_EXTENSIONS.has(ext)
}

export const getTranscodeCachePath = (
    sourcePath: string,
    options?: { musicDir?: string; cacheDir?: string }
): string => {
    const musicDir = path.resolve(options?.musicDir || MUSIC_DIR)
    const cacheDir = path.resolve(options?.cacheDir || TRANSCODE_CACHE_DIR)
    const resolvedSource = path.resolve(sourcePath)

    const rel = path.relative(musicDir, resolvedSource)
    const isInsideMusicDir = rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)

    if (isInsideMusicDir) {
        const parsed = path.parse(rel)
        return path.join(cacheDir, parsed.dir, `${parsed.name}.mp3`)
    }

    const hash = crypto.createHash('sha256').update(resolvedSource).digest('hex')
    return path.join(cacheDir, '_external', `${hash}.mp3`)
}

export const buildMp3TranscodeArgs = (
    inputPath: string,
    outputTarget: string
): string[] => {
    return [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-vn',
        '-map_metadata',
        '0',
        '-c:a',
        'libmp3lame',
        '-b:a',
        TRANSCODE_BITRATE,
        '-ar',
        TRANSCODE_SAMPLE_RATE,
        '-f',
        'mp3',
        outputTarget,
    ]
}

export const getValidCachedTranscodeStat = async (
    cachePath: string,
    sourceMtimeMs: number
) => {
    try {
        const stat = await fs.stat(cachePath)
        if (!stat.isFile() || stat.size <= 0) return null
        // Source modified after cache was written -> invalidate stale cache
        if (Number.isFinite(sourceMtimeMs) && stat.mtimeMs + 1000 < sourceMtimeMs) {
            return null
        }
        return stat
    } catch {
        return null
    }
}

/**
 * FILO slot pool (default max 2 for dual-core CPUs):
 * - Job 1 runs continuously.
 * - Job 2 runs alongside Job 1.
 * - When Job 3 arrives, pop & cancel Job 2 (the most recently added slot), then push Job 3.
 */
export class FiloSlotPool<T extends { cancel: () => void }> {
    private slots: T[] = []
    private readonly maxSlots: number

    constructor(maxSlots: number = DEFAULT_MAX_CONCURRENT_TRANSCODES) {
        this.maxSlots = Math.max(1, maxSlots)
    }

    register(entry: T): T | null {
        let evicted: T | null = null
        while (this.slots.length >= this.maxSlots) {
            const victim = this.slots.pop()
            if (victim) {
                evicted = victim
                victim.cancel()
            }
        }
        this.slots.push(entry)
        return evicted
    }

    remove(entry: T): void {
        const idx = this.slots.indexOf(entry)
        if (idx !== -1) {
            this.slots.splice(idx, 1)
        }
    }

    get size(): number {
        return this.slots.length
    }
}

interface ActiveJob {
    cachePath: string
    promise: Promise<string>
    cancel: () => void
}

const activeJobs = new Map<string, ActiveJob>()
const filoPool = new FiloSlotPool<ActiveJob>(DEFAULT_MAX_CONCURRENT_TRANSCODES)

const safeUnlink = async (filePath: string): Promise<void> => {
    try {
        await fs.unlink(filePath)
    } catch {
        // ignore missing temp files
    }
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
            } catch {
                // ignore
            }
        }
    }, KILL_GRACE_MS)
    if (typeof timer.unref === 'function') {
        timer.unref()
    }
}

export const ensureTranscodedToFile = async (
    sourcePath: string,
    cachePath: string,
    sourceMtimeMs: number
): Promise<string> => {
    const existing = await getValidCachedTranscodeStat(cachePath, sourceMtimeMs)
    if (existing) return cachePath

    const inFlight = activeJobs.get(cachePath)
    if (inFlight) {
        return inFlight.promise
    }

    let childRef: ChildProcess | null = null
    let cancelled = false
    let jobEntry!: ActiveJob

    const cancel = () => {
        if (cancelled) return
        cancelled = true
        if (childRef) {
            killChildGracefully(childRef)
        }
    }

    const jobPromise = (async (): Promise<string> => {
        const nonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
        const tmpPath = `${cachePath}.${nonce}.tmp`
        try {
            await fs.mkdir(path.dirname(cachePath), { recursive: true })
            const args = buildMp3TranscodeArgs(sourcePath, tmpPath)

            await new Promise<void>((resolve, reject) => {
                if (cancelled) {
                    reject(new Error(`transcode evicted for ${sourcePath}`))
                    return
                }
                const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] })
                childRef = child
                let stderr = ''
                const timer = setTimeout(() => {
                    killChildGracefully(child)
                    reject(new Error(`ffmpeg transcode timed out for ${sourcePath}`))
                }, TRANSCODE_TIMEOUT_MS)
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
                    if (cancelled) {
                        reject(new Error(`transcode evicted for ${sourcePath}`))
                    } else if (code === 0) {
                        resolve()
                    } else {
                        reject(new Error(`ffmpeg exited with code ${code}: ${stderr.trim()}`))
                    }
                })
            })

            await fs.rename(tmpPath, cachePath)
            return cachePath
        } catch (err) {
            await safeUnlink(tmpPath)
            throw err
        } finally {
            filoPool.remove(jobEntry)
            if (activeJobs.get(cachePath) === jobEntry) {
                activeJobs.delete(cachePath)
            }
        }
    })()

    jobEntry = { cachePath, promise: jobPromise, cancel }
    filoPool.register(jobEntry)
    activeJobs.set(cachePath, jobEntry)
    return jobPromise
}

export interface StreamingTranscodeSession {
    stream: PassThrough
    detachClient: () => void
    completion: Promise<string>
}

export const startStreamingTranscodeAndCache = async (
    sourcePath: string,
    cachePath: string
): Promise<StreamingTranscodeSession> => {
    await fs.mkdir(path.dirname(cachePath), { recursive: true })

    const nonce = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const tmpPath = `${cachePath}.${nonce}.tmp`
    const fileWriter = createWriteStream(tmpPath)
    const responseStream = new PassThrough()
    const args = buildMp3TranscodeArgs(sourcePath, 'pipe:1')

    let clientDetached = false
    let cancelled = false
    let finished = false
    let stderr = ''
    let childRef: ChildProcess | null = null
    let resolveCompletion!: (value: string) => void
    let rejectCompletion!: (reason: unknown) => void

    const completion = new Promise<string>((resolve, reject) => {
        resolveCompletion = resolve
        rejectCompletion = reject
    })
    // Prevent unhandled rejection when caller streams directly or job is evicted
    completion.catch(() => {})

    const cancel = () => {
        if (finished || cancelled) return
        cancelled = true
        clientDetached = true
        if (childRef) {
            killChildGracefully(childRef)
        }
        if (!responseStream.destroyed) {
            responseStream.destroy()
        }
        fileWriter.destroy()
    }

    const jobEntry: ActiveJob = { cachePath, promise: completion, cancel }
    filoPool.register(jobEntry)
    activeJobs.set(cachePath, jobEntry)

    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] })
    childRef = child

    const timeoutTimer = setTimeout(() => {
        if (!finished) {
            cancel()
        }
    }, TRANSCODE_TIMEOUT_MS)
    if (typeof timeoutTimer.unref === 'function') {
        timeoutTimer.unref()
    }

    /**
     * When the HTTP client disconnects early, only detach the response stream.
     * ffmpeg keeps running in the background to finish writing the cache file,
     * unless evicted by a newer job under the FILO pool policy or timed out.
     */
    const detachClient = () => {
        if (clientDetached) return
        clientDetached = true
        if (!responseStream.destroyed) {
            responseStream.destroy()
        }
        // Make sure stdout keeps flowing if it was paused for HTTP backpressure
        if (!finished && !cancelled && child.stdout && child.stdout.isPaused()) {
            child.stdout.resume()
        }
    }

    child.stderr?.on('data', (chunk) => {
        if (stderr.length < 2048) {
            stderr += chunk.toString('utf8')
        }
    })

    child.stdout?.on('data', (chunk: Buffer) => {
        if (!cancelled && !fileWriter.destroyed) {
            fileWriter.write(chunk)
        }
        if (!cancelled && !clientDetached && !responseStream.destroyed) {
            const canContinue = responseStream.write(chunk)
            if (!canContinue && child.stdout) {
                child.stdout.pause()
                responseStream.once('drain', () => {
                    if (!cancelled && !finished && !clientDetached && child.stdout) {
                        child.stdout.resume()
                    }
                })
            }
        }
    })

    fileWriter.on('error', () => {
        // Disk write failure shouldn't crash server; abort cleanly
        cancel()
    })

    const finalize = async (err?: Error | null, exitCode?: number | null) => {
        if (finished) return
        finished = true
        clearTimeout(timeoutTimer)
        filoPool.remove(jobEntry)
        if (activeJobs.get(cachePath) === jobEntry) {
            activeJobs.delete(cachePath)
        }

        if (!err && !cancelled && exitCode === 0) {
            await new Promise<void>((resolve) => {
                if (fileWriter.destroyed) {
                    resolve()
                    return
                }
                fileWriter.end(() => resolve())
            })
            try {
                await fs.rename(tmpPath, cachePath)
                if (!responseStream.destroyed && !responseStream.writableEnded) {
                    responseStream.end()
                }
                resolveCompletion(cachePath)
                return
            } catch (renameErr) {
                await safeUnlink(tmpPath)
                if (!responseStream.destroyed) {
                    responseStream.destroy(renameErr as Error)
                }
                rejectCompletion(renameErr)
                return
            }
        }

        if (!fileWriter.destroyed) {
            fileWriter.destroy()
        }
        await safeUnlink(tmpPath)
        const failure = err || new Error(cancelled ? 'transcode evicted' : `ffmpeg exited with code ${exitCode}: ${stderr.trim()}`)
        if (!responseStream.destroyed) {
            responseStream.destroy(failure)
        }
        rejectCompletion(failure)
    }

    child.once('error', (err) => {
        void finalize(err, null)
    })

    child.once('close', (code) => {
        void finalize(null, code)
    })

    return { stream: responseStream, detachClient, completion }
}

export const getInFlightTranscode = (cachePath: string): Promise<string> | null => {
    return activeJobs.get(cachePath)?.promise ?? null
}
