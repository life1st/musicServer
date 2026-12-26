import fs from 'fs/promises'
import path from 'path'
import { getMusicData } from '../../utils/music'
import { getAlbumId } from '../../utils/album'
import { libraryModel } from '../../model/libraryModel'
import { albumModel } from '../../model/albumModel'
import { playlistModel } from '../../model/playlistModel'
import { album as albumController } from '../album'
import { artistUtil } from '../../utils/artists'
import {
    BATCH_SIZE,
    formatDisplayPath,
    type PendingPersistItem,
    type ScanLogLevel,
    type ScanQueueItem,
} from './types'

export const MAX_IN_FLIGHT_FLUSHES = 2

export interface CollectQueueItemsParams {
    musicFiles: string[];
    dirCovers: Map<string, string>;
    existingMap: Map<string, { id: string; size: number; mtimeMs?: number; albumId?: string; path: string }>;
    deletedSet: Set<string>;
    musicDir: string;
    skipExist: boolean;
    skipDeleted: boolean;
    effectiveCheckModified: boolean;
    statConcurrency: number;
    signal: AbortSignal;
    onSkipped: () => void;
    onFailed: (filePath: string, reason: string) => void;
    onLog: (level: ScanLogLevel, message: string, filePath?: string) => void;
}

export const collectQueueItems = async (params: CollectQueueItemsParams): Promise<ScanQueueItem[]> => {
    const {
        musicFiles,
        dirCovers,
        existingMap,
        deletedSet,
        musicDir,
        skipExist,
        skipDeleted,
        effectiveCheckModified,
        statConcurrency,
        signal,
        onSkipped,
        onFailed,
        onLog,
    } = params

    const queueItems: ScanQueueItem[] = []
    const existingToCheck: Array<{
        musicPath: string;
        existing: { id: string; size: number; mtimeMs?: number; albumId?: string; path: string };
    }> = []

    for (const musicPath of musicFiles) {
        if (signal.aborted) break
        if (skipDeleted && deletedSet.has(musicPath)) {
            onSkipped()
            continue
        }
        const existing = existingMap.get(musicPath)
        if (skipExist && existing && existing.id && existing.id.trim()) {
            if (!effectiveCheckModified) {
                onSkipped()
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
                        onSkipped()
                    } else {
                        queueItems.push({
                            musicPath,
                            fallbackCoverPath: dirCovers.get(path.dirname(musicPath)),
                            stat: { size: st.size, mtimeMs: st.mtimeMs },
                            existingId: existing.id,
                            existingAlbumId: existing.albumId,
                        })
                    }
                } catch (err: unknown) {
                    const msg = err instanceof Error ? err.message : String(err)
                    onFailed(musicPath, msg)
                    onLog('error', `Stat failed: ${msg}`, formatDisplayPath(musicPath, musicDir))
                }
            }
        }
        await Promise.all(
            Array.from({ length: Math.min(statConcurrency, existingToCheck.length) }, () => checkRunner()),
        )
    }
    return queueItems
}

export interface BatchPersisterParams {
    musicDir: string;
    knownAlbumCovers: Set<string>;
    logDetailed: boolean;
    getProgress: () => { processed: number; queued: number };
    onCounts: (delta: { added: number; updated: number; wroteLibrary: boolean; wroteAlbums: boolean }) => void;
    onFlushError: (msg: string) => void;
    onLog: (level: ScanLogLevel, message: string, filePath?: string) => void;
    onStatusTick: () => void;
}

export const createBatchPersister = (params: BatchPersisterParams) => {
    const {
        musicDir,
        knownAlbumCovers,
        logDetailed,
        getProgress,
        onCounts,
        onFlushError,
        onLog,
        onStatusTick,
    } = params

    let pendingBatch: PendingPersistItem[] = []
    let flushChain: Promise<void> = Promise.resolve()
    let inFlightFlushes = 0
    let onFlushDrained: (() => void) | null = null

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

        const batchNow = Date.now()
        let newTrackSeq = 0
        for (const item of items) {
            if (!item.existingId && (typeof item.music.addedAt !== 'number' || !Number.isFinite(item.music.addedAt))) {
                item.music.addedAt = batchNow + newTrackSeq++
            }
        }

        const albumMap = await albumController.updateAlbumsBatch(items.map(i => ({ music: i.music })), musicDir)
        for (const item of items) {
            const computedAlbumId = getAlbumId(item.music, musicDir)
            const resolvedAlbumId = albumMap.get(computedAlbumId)?.albumId ?? computedAlbumId
            item.music.albumId = resolvedAlbumId
            if (item.music.coverUrl) knownAlbumCovers.add(resolvedAlbumId)
        }

        const { added, updated } = await libraryModel.bulkUpsert(items.map(i => i.music))
        onCounts({
            added,
            updated,
            wroteLibrary: added > 0 || updated > 0,
            wroteAlbums: albumMap.size > 0,
        })

        for (const item of items) {
            if (item.music.artist) {
                artistUtil.insertArtist({ name: item.music.artist }, { deferSave: true })
            }
        }

        if (logDetailed) {
            for (const item of items) {
                const action = item.existingId ? 'Updated' : 'Added'
                onLog('info', `${action}: ${item.music.title}`, formatDisplayPath(item.music.path, musicDir))
            }
        } else {
            const { processed, queued } = getProgress()
            onLog('info', `Batch saved: +${added} ~${updated} (progress ${processed}/${queued})`)
        }
        onStatusTick()
    }

    const enqueueFlush = (force = false) => {
        if (pendingBatch.length === 0 || (!force && pendingBatch.length < BATCH_SIZE)) return
        const chunk = pendingBatch
        pendingBatch = []
        inFlightFlushes++
        flushChain = flushChain.then(
            () => persistItems(chunk),
            () => persistItems(chunk),
        ).catch(err => {
            const msg = err instanceof Error ? err.message : String(err)
            console.error('[scan] failed to flush batch:', err)
            onFlushError(msg)
            onLog('error', `Batch flush failed: ${msg}`)
        }).finally(() => {
            inFlightFlushes = Math.max(0, inFlightFlushes - 1)
            if (inFlightFlushes < MAX_IN_FLIGHT_FLUSHES) onFlushDrained?.()
        })
    }

    return {
        push: (item: PendingPersistItem, forceFlush = false): boolean => {
            pendingBatch.push(item)
            if (forceFlush || pendingBatch.length >= BATCH_SIZE) {
                enqueueFlush(forceFlush)
                return true
            }
            return false
        },
        waitChain: () => flushChain,
        flushAll: async () => {
            enqueueFlush(true)
            await flushChain
        },
        backpressure: {
            shouldPause: () => inFlightFlushes >= MAX_IN_FLIGHT_FLUSHES,
            setOnResume: (cb: (() => void) | null) => { onFlushDrained = cb },
        },
    }
}

export interface RunConcurrentParsingParams {
    items: ScanQueueItem[];
    concurrency: number;
    musicDir: string;
    knownAlbumCovers: Set<string>;
    signal: AbortSignal;
    persister: ReturnType<typeof createBatchPersister>;
    onDequeue: () => void;
    onItemFailed: (filePath: string, reason: string) => void;
    onItemDone: () => void;
    onLog: (level: ScanLogLevel, message: string, filePath?: string) => void;
    onStatusTick: () => void;
}

export const runConcurrentParsing = async (params: RunConcurrentParsingParams): Promise<void> => {
    const {
        items,
        concurrency,
        musicDir,
        knownAlbumCovers,
        signal,
        persister,
        onDequeue,
        onItemFailed,
        onItemDone,
        onLog,
        onStatusTick,
    } = params

    if (items.length === 0 || signal.aborted) return
    const workerCount = Math.max(1, Math.min(concurrency, items.length))

    const runWorker = async () => {
        while (items.length > 0 && !signal.aborted) {
            if (persister.backpressure.shouldPause()) {
                await persister.waitChain()
                if (signal.aborted || items.length === 0) break
            }
            const item = items.pop()
            if (!item) break
            onDequeue()
            try {
                const music = await getMusicData(item.musicPath, {
                    extractCover: true,
                    fallbackCoverPath: item.fallbackCoverPath,
                    knownAlbumCovers,
                    stat: item.stat,
                    musicDir,
                })
                const flushed = persister.push({ music, existingId: item.existingId, existingAlbumId: item.existingAlbumId })
                if (flushed && workerCount === 1) {
                    await persister.waitChain()
                }
            } catch (err: unknown) {
                const msg = err instanceof Error ? err.message : String(err)
                onItemFailed(item.musicPath, msg)
                onLog('error', `Parse failed: ${msg}`, formatDisplayPath(item.musicPath, musicDir))
            } finally {
                onItemDone()
                onStatusTick()
            }
            await new Promise<void>(resolve => setImmediate(resolve))
        }
    }

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()))
}
