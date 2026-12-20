import { createReadStream, existsSync } from 'fs'
import fs from 'fs/promises'
import path from 'path'
import { Worker } from 'worker_threads'
import { COVER_DIR, MUSIC_DIR } from '../utils/path'
import { updateMusicID3 } from '../utils/file'
import { getMusicData } from '../utils/music'
import { getAlbumId } from '../utils/album'
import { computeScanWorkerCount, scanDirectoryTree } from '../utils/scanner'
import { libraryModel } from '../model/libraryModel'
import { albumModel } from '../model/albumModel'
import { playlistModel } from '../model/playlistModel'
import { album as albumController } from './album'
import { Music } from '../types/Music'
import { RESP_STATE } from '../shareCommon/consts'
import { excludeProps, filterExistProps } from '../utils/obj'
import { artistUtil } from '../utils/artists'
import { deleteCachedLyric } from '../utils/lyrics'
import type { GetMusicMetaResult, GetMusicMetaTask } from '../tasks/getMusicMeta'

const BATCH_SIZE = 50
const WORKER_TASK_TIMEOUT_MS = 30_000
const MAX_WORKER_RESTARTS = 3
const MAX_STATUS_ERRORS = 50
const STAT_CONCURRENCY = 4

export type ScanPhase = 'idle' | 'discovering' | 'parsing' | 'pruning' | 'compacting'

export interface ScanConfig {
    skipExist?: boolean;
    skipDeleted?: boolean;
    checkModified?: boolean;
    pruneMissing?: boolean;
    workerCount?: number;
    dirConcurrency?: number;
    musicDir?: string;
}

export interface ScanStatus {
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
            dirConcurrency = 4,
        } = config
        const musicDir = config.musicDir || MUSIC_DIR
        const startTime = Date.now()
        const abortController = new AbortController()
        this.abortController = abortController
        const { signal } = abortController

        this.isScanning = true
        this.scanningQueue = []
        this.finishCount = 0
        this.status = {
            ...createInitialStatus(),
            isScanning: true,
            phase: 'discovering',
            startedAt: startTime,
            lastFinishedAt: this.status.lastFinishedAt,
            lastDurationMs: this.status.lastDurationMs,
        }

        let wroteLibrary = false
        let wroteAlbums = false

        try {
            const [, existingMap, deletedSet, knownAlbumCovers] = await Promise.all([
                artistUtil.ready,
                libraryModel.getAllPathMeta(),
                libraryModel.getAllDeletedPaths(),
                loadKnownAlbumCovers(),
            ])

            const { musicFiles, dirCovers, errors: dirErrors, rootReadable } = await scanDirectoryTree(musicDir, {
                dirConcurrency,
                signal,
            })

            this.status.discovered = musicFiles.length
            for (const err of dirErrors) {
                this.pushStatusError(err.path, err.error)
            }

            if (signal.aborted) {
                return this.getScanStatus()
            }

            const discoveredSet = new Set(musicFiles)
            const queueItems: ScanQueueItem[] = []
            const existingToCheck: Array<{ musicPath: string; existing: { id: string; size: number; mtimeMs?: number; albumId?: string; path: string } }> = []

            for (const musicPath of musicFiles) {
                if (signal.aborted) break
                if (skipDeleted && deletedSet.has(musicPath)) {
                    this.status.skipped++
                    continue
                }
                const existing = existingMap.get(musicPath)
                if (skipExist && existing) {
                    if (!checkModified) {
                        this.status.skipped++
                        continue
                    }
                    existingToCheck.push({ musicPath, existing })
                    continue
                }
                queueItems.push({
                    musicPath,
                    fallbackCoverPath: dirCovers.get(path.dirname(musicPath)),
                    existingId: existing?.id,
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
                            this.pushStatusError(musicPath, err?.message || String(err))
                        }
                    }
                }
                const runners = Array.from(
                    { length: Math.min(STAT_CONCURRENCY, existingToCheck.length) },
                    () => checkRunner(),
                )
                await Promise.all(runners)
            }

            if (signal.aborted) {
                return this.getScanStatus()
            }

            this.scanningQueue = queueItems.map(item => item.musicPath)
            this.status.queued = queueItems.length
            this.status.phase = 'parsing'

            let pendingBatch: PendingPersistItem[] = []
            let flushChain: Promise<void> = Promise.resolve()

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
            }

            const enqueueFlush = (force = false) => {
                if (pendingBatch.length === 0) return
                if (!force && pendingBatch.length < BATCH_SIZE) return
                const chunk = pendingBatch
                pendingBatch = []
                flushChain = flushChain.then(
                    () => persistItems(chunk),
                    () => persistItems(chunk),
                ).catch(err => {
                    console.error('[scan] failed to flush batch:', err)
                    this.pushStatusError('batch', err?.message || String(err))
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
                        this.pushStatusError(item.musicPath, err?.message || String(err))
                    } finally {
                        this.finishCount++
                        this.status.processed++
                    }
                    await new Promise<void>(resolve => setImmediate(resolve))
                }
            }

            const requestedWorkers = config.workerCount ?? computeScanWorkerCount()
            const getMusicMetaScript = path.resolve('dist/getMusicMeta.js')
            const canUseWorkers = requestedWorkers > 1
                && queueItems.length > 1
                && existsSync(getMusicMetaScript)

            if (!canUseWorkers) {
                this.status.workerCount = 1
                await runSerialItems(queueItems)
            } else {
                const workerCount = Math.min(requestedWorkers, queueItems.length)
                this.status.workerCount = workerCount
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
                )
                if (remaining.length > 0 && !signal.aborted) {
                    console.warn(`[scan] falling back to in-process parsing for ${remaining.length} remaining tracks`)
                    await runSerialItems(remaining)
                }
            }

            enqueueFlush(true)
            await flushChain

            if (pruneMissing && rootReadable && dirErrors.length === 0 && !signal.aborted) {
                this.status.phase = 'pruning'
                for (const [existingPath, meta] of existingMap.entries()) {
                    if (signal.aborted) break
                    if (discoveredSet.has(existingPath)) continue
                    const deleted = await libraryModel.deleteMusic(meta.id, { saveToDel: false })
                    if (deleted > 0) {
                        this.status.pruned++
                        wroteLibrary = true
                    }
                    if (meta.albumId) {
                        const removed = await albumModel.removeMusicFromAlbum(meta.albumId, meta.id)
                        if (removed) wroteAlbums = true
                    }
                    await deleteCachedLyric(existingPath).catch(() => false)
                }
                const removedAlbums = await albumModel.deleteEmptyAlbums()
                if (removedAlbums > 0) wroteAlbums = true
            }

            if (!signal.aborted) {
                this.status.phase = 'compacting'
                await artistUtil.flush()
                if (wroteLibrary) {
                    await libraryModel.compactDatafile()
                }
                if (wroteAlbums) {
                    await albumModel.compactDatafile()
                }
            }
        } catch (err: any) {
            console.error('[scan] unexpected scan failure:', err)
            this.pushStatusError(musicDir, err?.message || String(err))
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

            console.log(
                `scan finish. workers=${this.status.workerCount} discovered=${this.status.discovered} added=${this.status.added} updated=${this.status.updated} skipped=${this.status.skipped} pruned=${this.status.pruned} failed=${this.status.failed} time=${((finishedAt - startTime) / 1000).toFixed(2)}s`
            )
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
                }

                if (pending.length > 0 && slot.restarts < MAX_WORKER_RESTARTS && !signal.aborted) {
                    slot.restarts++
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
                    const worker = new Worker(workerScript)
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
                            this.pushStatusError(current.item.musicPath, msg?.error || 'failed to parse metadata')
                        }
                        this.finishCount++
                        this.status.processed++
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

    async updateMeta(musicId: string, info: Record<string, any>) {
        const {
            title, artist, album, year, genre, trackNumber,
        } = info || {}
        const tags = filterExistProps({
            title, artist, album, year, genre, trackNumber
        })
        const music = await libraryModel.getMusic(musicId)

        let isSuccess = false
        if (music?.path) {
            const needUpdateId3 = Object.keys(tags).some(k => tags[k] !== (music as any)[k])
            isSuccess = needUpdateId3 ? await updateMusicID3(music.path, tags) : true
            if (isSuccess) {
                const musicMeta = needUpdateId3 ? await getMusicData(music.path, { extractCover: true }) : music
                const idChanged = musicMeta.id !== musicId
                if (idChanged) {
                    await Promise.all([
                        albumModel.replaceMusicId(musicId, musicMeta.id, music.albumId),
                        playlistModel.replaceMusicId(musicId, musicMeta.id),
                    ])
                }
                await albumController.updateAlbumBy({ music: musicMeta })
                return libraryModel.updateMusic(musicMeta, { prevId: musicId })
            }
        }
        return isSuccess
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
            }
            return RESP_STATE.success
        }
        return RESP_STATE.alreadyDone
    }
}

const library = new Library()

export { library }
