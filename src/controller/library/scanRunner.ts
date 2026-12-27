import { MUSIC_DIR } from '../../utils/path'
import { clampInt } from '../../utils/number'
import {
    computeScanWorkerCount,
    getExtraIgnoreNames,
    scanDirectoryTree,
} from '../../utils/scanner'
import { libraryModel } from '../../model/libraryModel'
import { albumModel } from '../../model/albumModel'
import { artistUtil } from '../../utils/artists'
import { artistCoverFetcher } from '../../utils/artistCoverProvider'
import { albumCoverFetcher } from '../../utils/albumCoverProvider'
import type { PrunePreview } from '../../types/libraryTask'
import { computePruneCandidates, executePrune } from './prune'
import { collectQueueItems, createBatchPersister, runConcurrentParsing } from './scanPipeline'
import {
    DEFAULT_DIR_CONCURRENCY,
    DEFAULT_STAT_CONCURRENCY,
    DETAILED_LOG_THRESHOLD,
    MAX_PRUNE_PREVIEW_SAMPLES,
    MAX_STATUS_ERRORS,
    STATUS_BROADCAST_INTERVAL_MS,
    createInitialStatus,
    formatDisplayPath,
    loadKnownAlbumCovers,
    type ScanConfig,
    type ScanLogLevel,
    type ScanQueueItem,
    type ScanSseEvent,
    type ScanStatus,
} from './types'

export class ScanRunner {
    isScanning = false
    scanningQueue: string[] = []
    finishCount = 0

    private status: ScanStatus = createInitialStatus()
    private activeScanPromise: Promise<ScanStatus> | null = null
    private abortController: AbortController | null = null
    private scanSeq = 0
    private logSeq = 0
    private onEvent: ((ev: ScanSseEvent) => void) | null = null
    private lastStatusBroadcastAt = 0
    private statusTimer: NodeJS.Timeout | null = null

    private clearStatusTimer(): void {
        if (this.statusTimer) {
            clearTimeout(this.statusTimer)
            this.statusTimer = null
        }
    }

    private emitStatus(force = false): void {
        if (!this.onEvent) return
        const send = () => {
            this.lastStatusBroadcastAt = Date.now()
            this.onEvent?.({ event: 'status', data: this.getScanStatus() })
        }
        if (force) {
            this.clearStatusTimer()
            send()
            return
        }
        const elapsed = Date.now() - this.lastStatusBroadcastAt
        if (elapsed >= STATUS_BROADCAST_INTERVAL_MS) {
            this.clearStatusTimer()
            send()
        } else if (!this.statusTimer) {
            this.statusTimer = setTimeout(() => {
                this.statusTimer = null
                send()
            }, STATUS_BROADCAST_INTERVAL_MS - elapsed)
            this.statusTimer.unref?.()
        }
    }

    private emitLog(level: ScanLogLevel, message: string, filePath?: string): void {
        if (!this.onEvent) return
        const id = ++this.logSeq
        this.onEvent({
            event: 'log',
            id,
            data: {
                id,
                scanId: this.status.scanId || 'system',
                ts: Date.now(),
                level,
                phase: this.status.phase,
                message,
                ...(filePath ? { path: filePath } : {}),
            },
        })
    }

    private emitDone(finalStatus: ScanStatus): void {
        this.clearStatusTimer()
        this.onEvent?.({ event: 'done', data: finalStatus })
    }

    private pushStatusError(filePath: string, error: string): void {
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
        this.abortController?.abort()
        this.isScanning = false
        this.status.isScanning = false
        this.status.phase = 'idle'
    }

    async previewPrune(config?: { musicDir?: string; dirConcurrency?: number }): Promise<PrunePreview> {
        const musicDir = config?.musicDir || MUSIC_DIR
        const dirConcurrency = clampInt(config?.dirConcurrency, 1, 32, DEFAULT_DIR_CONCURRENCY)
        const extraIgnore = getExtraIgnoreNames()
        const [existingMap, scanResult] = await Promise.all([
            libraryModel.getAllPathMeta(),
            scanDirectoryTree(musicDir, { dirConcurrency, extraIgnore }),
        ])
        const { toRemove, counts, skippedReason } = computePruneCandidates(existingMap, new Set(scanResult.musicFiles), {
            musicDir, extraIgnore, rootReadable: scanResult.rootReadable, dirErrorsCount: scanResult.errors.length, pruneMissing: true,
        })
        const samples = Array.from(toRemove.keys()).slice(0, MAX_PRUNE_PREVIEW_SAMPLES).map(p => formatDisplayPath(p, musicDir))
        return {
            missing: counts.missing, ignored: counts.ignored, corrupt: counts.corrupt,
            total: toRemove.size, discovered: scanResult.musicFiles.length,
            ...(skippedReason ? { skippedReason } : {}), samples,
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

    async scan(config: ScanConfig = {}): Promise<[scanning: string[], finishCount: number]> {
        if (!this.activeScanPromise) {
            void this.runScan(config)
        }
        return [this.scanningQueue.slice(-10), this.finishCount]
    }

    private async executeScan(config: ScanConfig): Promise<ScanStatus> {
        const { skipExist = true, skipDeleted = true, checkModified = true, pruneMissing = false, pruneOnly = false } = config
        const effectivePruneMissing = pruneOnly ? true : pruneMissing
        const effectiveCheckModified = pruneOnly ? false : checkModified
        const dirConcurrency = clampInt(config.dirConcurrency, 1, 32, DEFAULT_DIR_CONCURRENCY)
        const statConcurrency = clampInt(config.statConcurrency, 1, 64, DEFAULT_STAT_CONCURRENCY)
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
        this.logSeq = 0
        this.lastStatusBroadcastAt = 0
        this.clearStatusTimer()
        this.onEvent = config.onEvent ?? null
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

            if (!signal.aborted) {
                const pruneRes = await executePrune({
                    existingMap, discoveredSet: new Set(musicFiles), musicDir, extraIgnore,
                    rootReadable, dirErrorsCount: dirErrors.length, pruneMissing: effectivePruneMissing, signal,
                    onPhasePrune: () => { this.status.phase = 'pruning'; this.emitStatus(true) },
                    onSkippedReason: (reason) => { this.status.skippedPruneReason = reason; this.emitLog('warn', reason); this.emitStatus(true) },
                    onPruned: (delta) => { this.status.pruned += delta },
                    getTotalPruned: () => this.status.pruned,
                    onLog: (level, message, filePath) => this.emitLog(level, message, filePath),
                })
                if (pruneRes.wroteLibrary) wroteLibrary = true
                if (pruneRes.wroteAlbums) wroteAlbums = true
                if (pruneRes.wroteLibrary || pruneRes.wroteAlbums) this.emitStatus(true)
            }

            if (pruneOnly) {
                this.status.queued = 0
                this.status.skipped = musicFiles.length
                this.emitLog('info', `Fast prune-only mode complete (${musicFiles.length} files skipped without stat/parse)`)
            } else {
                const queueItems = await collectQueueItems({
                    musicFiles, dirCovers, existingMap, deletedSet, musicDir,
                    skipExist, skipDeleted, effectiveCheckModified, statConcurrency, signal,
                    onSkipped: () => { this.status.skipped++ },
                    onFailed: (filePath, reason) => { this.status.failed++; this.pushStatusError(filePath, reason) },
                    onLog: (level, message, filePath) => this.emitLog(level, message, filePath),
                })

                if (signal.aborted) {
                    this.emitLog('warn', 'Scan aborted before parsing')
                    return this.getScanStatus()
                }

                const persistResult = await this.parseQueueItems({
                    queueItems,
                    musicDir,
                    knownAlbumCovers,
                    workerCount: config.workerCount,
                    signal,
                })
                if (persistResult.wroteLibrary) wroteLibrary = true
                if (persistResult.wroteAlbums) wroteAlbums = true
            }

            if (!signal.aborted) {
                if (wroteLibrary || wroteAlbums) {
                    this.status.phase = 'compacting'
                    this.emitStatus(true)
                    const rebuildStats = await artistUtil.rebuildFromLibrary({ dirArtistCovers: artistCovers })
                    artistCoverFetcher.enqueueMissing(await artistUtil.getArtists())
                    albumCoverFetcher.enqueueMissing(await albumModel.getAllAlbums())
                    if (wroteLibrary) await libraryModel.compactDatafile()
                    if (wroteAlbums) await albumModel.compactDatafile()
                    this.emitLog(
                        'info',
                        `Compacted database files and rebuilt artists (${rebuildStats.total} active, ${rebuildStats.pruned} pruned)`,
                    )
                } else {
                    this.emitLog('info', 'No library changes detected; skipped artist rebuild and compaction')
                }
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err)
            console.error('[scan] unexpected scan failure:', err)
            this.pushStatusError(musicDir, msg)
            this.emitLog('error', `Unexpected scan failure: ${msg}`, musicDir)
        } finally {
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
            const finalStatus = this.getScanStatus()
            this.emitStatus(true)
            this.emitDone(finalStatus)
            this.clearStatusTimer()
            this.onEvent = null
        }

        return this.getScanStatus()
    }

    private async parseQueueItems(params: {
        queueItems: ScanQueueItem[];
        musicDir: string;
        knownAlbumCovers: Set<string>;
        workerCount?: number;
        signal: AbortSignal;
    }): Promise<{ wroteLibrary: boolean; wroteAlbums: boolean }> {
        const { queueItems, musicDir, knownAlbumCovers, signal } = params
        let wroteLibrary = false
        let wroteAlbums = false

        this.scanningQueue = queueItems.map(item => item.musicPath)
        this.status.queued = queueItems.length
        this.status.phase = 'parsing'
        this.emitStatus(true)
        this.emitLog('info', `Queued ${queueItems.length} files for parsing (${this.status.skipped} skipped)`)

        const persister = createBatchPersister({
            musicDir,
            knownAlbumCovers,
            logDetailed: queueItems.length <= DETAILED_LOG_THRESHOLD,
            getProgress: () => ({ processed: this.status.processed, queued: this.status.queued }),
            onCounts: ({ added, updated, wroteLibrary: wl, wroteAlbums: wa }) => {
                this.status.added += added
                this.status.updated += updated
                if (wl) wroteLibrary = true
                if (wa) wroteAlbums = true
            },
            onFlushError: (msg) => this.pushStatusError('batch', msg),
            onLog: (level, message, filePath) => this.emitLog(level, message, filePath),
            onStatusTick: () => this.emitStatus(false),
        })

        const requestedWorkers = params.workerCount ?? computeScanWorkerCount()
        const concurrency = queueItems.length > 0
            ? clampInt(requestedWorkers, 1, queueItems.length, 1)
            : 1
        this.status.workerCount = concurrency
        this.emitStatus(true)
        if (queueItems.length > 0) {
            this.emitLog('info', `Parsing in-process (concurrency=${concurrency})`)
        }
        await runConcurrentParsing({
            items: queueItems,
            concurrency,
            musicDir,
            knownAlbumCovers,
            signal,
            persister,
            onDequeue: () => { this.scanningQueue.pop() },
            onItemFailed: (filePath: string, reason: string) => {
                this.status.failed++
                this.pushStatusError(filePath, reason)
            },
            onItemDone: () => {
                this.finishCount++
                this.status.processed++
            },
            onLog: (level: ScanLogLevel, message: string, filePath?: string) => this.emitLog(level, message, filePath),
            onStatusTick: () => this.emitStatus(false),
        })

        await persister.flushAll()
        return { wroteLibrary, wroteAlbums }
    }
}
