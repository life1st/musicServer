import path from 'path'
import { Worker } from 'worker_threads'
import { COVER_DIR } from '../../utils/path'
import { getAlbumId } from '../../utils/album'
import type { Music } from '../../types/Music'
import type { GetMusicMetaResult, GetMusicMetaTask } from '../../tasks/getMusicMeta'
import {
    MAX_WORKER_RESTARTS,
    WORKER_MAX_OLD_GEN_MB,
    WORKER_TASK_TIMEOUT_MS,
    formatDisplayPath,
    type ScanLogLevel,
    type ScanQueueItem,
} from './types'

export interface WorkerPoolOptions {
    queueItems: ScanQueueItem[];
    workerCount: number;
    workerScript: string;
    musicDir: string;
    knownAlbumCovers: Set<string>;
    signal: AbortSignal;
    activeWorkers: Set<Worker>;
    onDequeue: () => void;
    onResult: (item: ScanQueueItem, music: Music) => void;
    onItemFailed: (filePath: string, reason: string) => void;
    onItemDone: () => void;
    onLog: (level: ScanLogLevel, message: string, filePath?: string) => void;
    onStatusTick: () => void;
    backpressure?: {
        shouldPause: () => boolean;
        setOnResume: (cb: (() => void) | null) => void;
    };
}

interface WorkerSlot {
    worker: Worker | null;
    restarts: number;
    dead: boolean;
    current: {
        taskId: number;
        item: ScanQueueItem;
        timer: NodeJS.Timeout;
    } | null;
}

export const runMetaWorkerPool = (options: WorkerPoolOptions): Promise<ScanQueueItem[]> => {
    const {
        queueItems,
        workerCount,
        workerScript,
        musicDir,
        knownAlbumCovers,
        signal,
        activeWorkers,
        onDequeue,
        onResult,
        onItemFailed,
        onItemDone,
        onLog,
        onStatusTick,
        backpressure,
    } = options

    return new Promise(resolve => {
        let nextTaskId = 1
        let settled = false
        const pending = queueItems
        const slots: WorkerSlot[] = Array.from({ length: workerCount }, () => ({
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
                    activeWorkers.delete(w)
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

        const handleSlotFailure = (
            slot: WorkerSlot,
            idx: number,
            reason: string,
            timedOutTask?: { taskId: number; item: ScanQueueItem },
        ) => {
            if (settled) return
            const active = timedOutTask ?? slot.current
            if (slot.current && (!timedOutTask || slot.current.taskId === timedOutTask.taskId)) {
                clearTimeout(slot.current.timer)
                slot.current = null
            }
            if (slot.worker) {
                const old = slot.worker
                slot.worker = null
                activeWorkers.delete(old)
                old.removeAllListeners()
                void old.terminate().catch(() => {})
            }
            if (active) {
                onItemFailed(active.item.musicPath, reason)
                onItemDone()
                onLog('error', reason, formatDisplayPath(active.item.musicPath, musicDir))
                onStatusTick()
            }

            if (pending.length > 0 && slot.restarts < MAX_WORKER_RESTARTS && !signal.aborted) {
                slot.restarts++
                onLog('warn', `Restarting worker ${idx} (attempt ${slot.restarts}/${MAX_WORKER_RESTARTS})`)
                spawnSlot(slot, idx)
                dispatch(slot, idx)
            } else {
                slot.dead = true
                checkDone()
            }
        }

        const dispatch = (slot: WorkerSlot, idx: number) => {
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
            onDequeue()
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
            } catch (err: unknown) {
                const msg = err instanceof Error ? err.message : String(err)
                handleSlotFailure(slot, idx, msg, slot.current)
            }
        }

        const spawnSlot = (slot: WorkerSlot, idx: number) => {
            try {
                const worker = new Worker(workerScript, {
                    resourceLimits: {
                        maxOldGenerationSizeMb: WORKER_MAX_OLD_GEN_MB,
                    },
                })
                slot.worker = worker
                activeWorkers.add(worker)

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
                        const errMsg = msg?.error || 'failed to parse metadata'
                        onItemFailed(current.item.musicPath, errMsg)
                        onLog('error', `Parse failed: ${errMsg}`, formatDisplayPath(current.item.musicPath, musicDir))
                    }
                    onItemDone()
                    onStatusTick()
                    dispatch(slot, idx)
                })

                worker.on('error', (err) => {
                    handleSlotFailure(slot, idx, `worker error: ${err.message}`)
                })
                worker.on('exit', (code) => {
                    if (slot.worker !== worker) return
                    handleSlotFailure(slot, idx, `worker exited with code ${code}`)
                })
            } catch (err: unknown) {
                const msg = err instanceof Error ? err.message : String(err)
                console.warn(`[scan] failed to spawn worker ${idx}:`, msg)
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
