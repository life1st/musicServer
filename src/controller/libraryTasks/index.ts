import { library, type ScanConfig, type ScanLogEntry, type ScanSseEvent, type ScanStatus } from '../library'
import { album, type RebuildAlbumsOptions, type RebuildAlbumsResult } from '../album'
import {
    artistUtil,
    type Artist,
    type MergeArtistsResult,
    type RebuildArtistsOptions,
} from '../../utils/artists'
import { artistCoverFetcher } from '../../utils/artistCoverProvider'
import { albumCoverFetcher } from '../../utils/albumCoverProvider'
import { albumModel } from '../../model/albumModel'
import { SseEventHub } from '../../utils/sseHub'
import type {
    LibraryTask,
    TaskError,
    TaskKind,
    TaskLogEntry,
    TaskLogLevel,
    TaskSnapshot,
    TaskSseEvent,
    TaskState,
    TaskTrigger,
} from '../../types/libraryTask'
import {
    cloneTask,
    estimateTaskRemainingMs,
    getInitialPhase,
    isScanKind,
    mapScanProgress,
    mapScanSummary,
    resolveScanConfig,
    type TaskEtaEstimate,
} from './mappers'

export {
    cloneTask,
    estimateTaskRemainingMs,
    getInitialPhase,
    isScanKind,
    mapScanProgress,
    mapScanSummary,
    resolveScanConfig,
    type TaskEtaEstimate,
} from './mappers'

const MAX_LOG_BUFFER = 500
const MAX_TASK_ERRORS = 50
const STATUS_BROADCAST_INTERVAL_MS = 250

export interface LibraryTaskDeps {
    library: {
        runScan: (config?: ScanConfig) => Promise<ScanStatus>;
        stopScan: () => void;
        getScanStatus: () => ScanStatus;
    };
    album: {
        createAlbumFromLibrary: (options?: RebuildAlbumsOptions) => Promise<RebuildAlbumsResult>;
    };
    artistUtil: {
        rebuildFromLibrary: (options?: RebuildArtistsOptions) => Promise<{ total: number; pruned: number; aborted?: boolean }>;
        getArtists: () => Promise<Artist[]>;
        mergeArtists?: (params: {
            sourceIdOrName: string;
            targetIdOrName: string;
            writeFileMeta?: boolean;
            onProgress?: (progress: { phase: 'writeback' | 'albums' | 'rebuilding'; done: number; total: number }) => void;
        }) => Promise<MergeArtistsResult>;
    };
    artistCoverFetcher: {
        enqueueMissing: (artists: Artist[]) => number;
    };
}

export interface MergeArtistsTaskConfig {
    source: string;
    target: string;
    sourceName?: string;
    targetName?: string;
    writeFileMeta?: boolean;
}

export interface StartTaskOptions {
    trigger?: TaskTrigger;
    scanConfig?: ScanConfig;
    mergeConfig?: MergeArtistsTaskConfig;
}

export type StartTaskResult =
    | { ok: true; task: LibraryTask; done: Promise<LibraryTask> }
    | {
        ok: false;
        error: 'busy';
        skipped?: boolean;
        current: LibraryTask;
        elapsedMs: number;
        estimatedRemainingMs: number;
        estimatedRemainingSeconds: number;
    }

export type AbortTaskResult =
    | { ok: true; task: LibraryTask }
    | { ok: false; status: 404 | 409; error: string; task?: LibraryTask }

export class LibraryTaskExecutor {
    private deps: LibraryTaskDeps
    private current: LibraryTask | null = null
    private last: LibraryTask | null = null
    private activePromise: Promise<LibraryTask> | null = null
    private activeAbortController: AbortController | null = null
    private abortRequested = false
    private taskSeq = 0
    private hub = new SseEventHub<LibraryTask, TaskLogEntry, TaskSseEvent>({
        maxLogBuffer: MAX_LOG_BUFFER,
        statusBroadcastIntervalMs: STATUS_BROADCAST_INTERVAL_MS,
        events: {
            status: 'task.status',
            log: 'task.log',
            done: 'task.done',
        },
        wrapStatus: (task) => ({ task }),
        wrapLog: (entry) => ({ entry }),
        wrapDone: (task) => ({ task }),
    })

    constructor(deps?: Partial<LibraryTaskDeps>) {
        this.deps = {
            library: deps?.library ?? library,
            album: deps?.album ?? album,
            artistUtil: deps?.artistUtil ?? artistUtil,
            artistCoverFetcher: deps?.artistCoverFetcher ?? artistCoverFetcher,
        }
    }

    private emitStatus(task: LibraryTask, force = false): void {
        this.hub.emitStatus(() => cloneTask(task), force)
    }

    private emitLog(
        task: LibraryTask,
        level: TaskLogLevel,
        message: string,
        filePath?: string,
        phase?: string,
        ts?: number,
    ): void {
        this.hub.emitLog({
            taskId: task.taskId,
            kind: task.kind,
            ts: ts ?? Date.now(),
            level,
            phase: phase ?? task.phase,
            message,
            ...(filePath ? { path: filePath } : {}),
        })
    }

    getCurrent(): LibraryTask | null {
        return this.current ? cloneTask(this.current) : null
    }

    getLast(): LibraryTask | null {
        return this.last ? cloneTask(this.last) : null
    }

    getState(): { current: LibraryTask | null; last: LibraryTask | null } {
        return {
            current: this.getCurrent(),
            last: this.getLast(),
        }
    }

    getSnapshot(afterId = 0, clientTaskId?: string): TaskSnapshot {
        const activeOrLastId = this.current?.taskId ?? this.last?.taskId ?? null
        const logSnapshot = this.hub.getSnapshot(afterId, clientTaskId, activeOrLastId)
        return {
            current: this.getCurrent(),
            last: this.getLast(),
            ...logSnapshot,
        }
    }

    subscribe(subscriber: { onEvent: (ev: TaskSseEvent) => void; onClose: () => void }): () => void {
        return this.hub.subscribe(subscriber)
    }

    closeSseClients(): void {
        this.hub.closeAll()
    }

    waitForCurrent(): Promise<LibraryTask | null> {
        return this.activePromise ?? Promise.resolve(this.getLast())
    }

    start(kind: TaskKind, options: StartTaskOptions = {}): StartTaskResult {
        const trigger: TaskTrigger = options.trigger ?? 'user'
        if (this.current) {
            const current = cloneTask(this.current)
            const eta = estimateTaskRemainingMs(current)
            if (trigger === 'schedule') {
                return { ok: false, error: 'busy', skipped: true, current, ...eta }
            }
            return { ok: false, error: 'busy', current, ...eta }
        }

        const startedAt = Date.now()
        const taskId = `${startedAt}-${++this.taskSeq}`
        const task: LibraryTask = {
            taskId,
            kind,
            trigger,
            state: 'running',
            phase: getInitialPhase(kind),
            progress: { done: 0, total: 0 },
            ...(kind === 'merge_artists' && options.mergeConfig
                ? {
                    summary: {
                        sourceName: options.mergeConfig.sourceName || options.mergeConfig.source,
                        targetName: options.mergeConfig.targetName || options.mergeConfig.target,
                    },
                }
                : {}),
            startedAt,
        }

        const abortController = new AbortController()
        this.current = task
        this.activeAbortController = abortController
        this.abortRequested = false
        this.hub.clearLogs()

        this.emitStatus(task, true)

        const done = this.executeTask(task, abortController.signal, options.scanConfig, options.mergeConfig)
        this.activePromise = done
        return { ok: true, task: cloneTask(task), done }
    }

    abort(taskId?: string): AbortTaskResult {
        if (!this.current) {
            if (taskId && this.last?.taskId === taskId) {
                return { ok: false, status: 409, error: 'task already finished', task: cloneTask(this.last) }
            }
            return { ok: false, status: 404, error: taskId ? 'task not found' : 'no active task' }
        }
        if (taskId && this.current.taskId !== taskId) {
            if (this.last?.taskId === taskId) {
                return { ok: false, status: 409, error: 'task already finished', task: cloneTask(this.last) }
            }
            return { ok: false, status: 404, error: 'task not found' }
        }

        const firstRequest = !this.abortRequested
        this.abortRequested = true
        this.activeAbortController?.abort()
        if (isScanKind(this.current.kind)) {
            this.deps.library.stopScan()
        }
        if (firstRequest) {
            this.emitLog(this.current, 'warn', '已请求中止当前任务')
        }
        return { ok: true, task: cloneTask(this.current) }
    }

    private async executeTask(
        task: LibraryTask,
        signal: AbortSignal,
        scanConfig?: ScanConfig,
        mergeConfig?: MergeArtistsTaskConfig,
    ): Promise<LibraryTask> {
        let finalState: TaskState = 'done'
        try {
            if (isScanKind(task.kind)) {
                finalState = await this.runScanTask(task, signal, scanConfig)
            } else if (task.kind === 'rebuild_albums') {
                finalState = await this.runRebuildAlbumsTask(task, signal)
            } else if (task.kind === 'rebuild_artists') {
                finalState = await this.runRebuildArtistsTask(task, signal)
            } else if (task.kind === 'merge_artists') {
                finalState = await this.runMergeArtistsTask(task, mergeConfig)
            }
        } catch (err: unknown) {
            if (this.abortRequested || signal.aborted) {
                finalState = 'aborted'
                this.emitLog(task, 'warn', '任务已中止')
            } else {
                const msg = err instanceof Error ? err.message : String(err)
                finalState = 'failed'
                task.errors = [...(task.errors || []), { path: task.kind, error: msg }].slice(-MAX_TASK_ERRORS)
                this.emitLog(task, 'error', `任务执行失败: ${msg}`)
            }
        } finally {
            const finishedAt = Date.now()
            task.state = finalState
            task.phase = 'idle'
            task.finishedAt = finishedAt
            task.summary = {
                ...(task.summary || {}),
                durationMs: finishedAt - task.startedAt,
            }
            const completed = cloneTask(task)
            this.current = null
            this.last = completed
            this.activeAbortController = null
            this.activePromise = null
            this.abortRequested = false
            this.hub.emitDone(completed)
        }
        return this.last!
    }

    private async runScanTask(task: LibraryTask, signal: AbortSignal, scanConfig?: ScanConfig): Promise<TaskState> {
        const effectiveConfig = resolveScanConfig(task.kind, scanConfig)
        const onEvent = (ev: ScanSseEvent) => {
            if (this.current !== task) return
            if (ev.event === 'log') {
                const entry = ev.data as ScanLogEntry
                this.emitLog(task, entry.level, entry.message, entry.path, entry.phase, entry.ts)
            } else if (ev.event === 'status') {
                const scanStatus = ev.data as ScanStatus
                task.summary = mapScanSummary(scanStatus, Date.now() - task.startedAt)
                task.errors = scanStatus.errors.slice(-MAX_TASK_ERRORS)
                if (scanStatus.skippedPruneReason) {
                    task.skippedPruneReason = scanStatus.skippedPruneReason
                } else {
                    delete task.skippedPruneReason
                }
                if (scanStatus.isScanning) {
                    const phaseChanged = task.phase !== scanStatus.phase
                    task.phase = scanStatus.phase
                    task.progress = mapScanProgress(task.kind, scanStatus)
                    this.emitStatus(task, phaseChanged)
                }
            }
        }

        const finalStatus = await this.deps.library.runScan({ ...effectiveConfig, onEvent })
        task.summary = mapScanSummary(finalStatus, Date.now() - task.startedAt)
        task.errors = finalStatus.errors.slice(-MAX_TASK_ERRORS)
        if (finalStatus.skippedPruneReason) {
            task.skippedPruneReason = finalStatus.skippedPruneReason
        } else {
            delete task.skippedPruneReason
        }
        task.progress = mapScanProgress(task.kind, finalStatus, true)
        return (this.abortRequested || signal.aborted) ? 'aborted' : 'done'
    }

    private async runRebuildAlbumsTask(task: LibraryTask, signal: AbortSignal): Promise<TaskState> {
        this.emitLog(task, 'info', '开始重建专辑索引')
        const res = await this.deps.album.createAlbumFromLibrary({
            signal,
            onProgress: ({ phase, done, total }) => {
                if (this.current !== task) return
                const phaseChanged = task.phase !== phase
                task.phase = phase
                task.progress = { done, total }
                this.emitStatus(task, phaseChanged)
            },
            onLog: (level, message, filePath) => {
                if (this.current !== task) return
                this.emitLog(task, level, message, filePath)
            },
        })

        if (res.skipped) {
            const reason = res.reason || 'already running'
            task.errors = [{ path: 'album', error: reason }]
            this.emitLog(task, 'error', `专辑索引重建跳过：${reason}`)
            return 'failed'
        }

        const aborted = Boolean(res.aborted || this.abortRequested || signal.aborted)
        const count = res.count ?? 0
        const deletedAlbums = res.deleteAlbumsCount ?? 0
        const errors: TaskError[] = (res.errors || []).slice(-MAX_TASK_ERRORS)
        task.errors = errors
        const queuedCovers = aborted ? 0 : albumCoverFetcher.enqueueMissing(await albumModel.getAllAlbums())
        task.summary = { count, total: count, deletedAlbums, queuedCovers, failed: errors.length, durationMs: Date.now() - task.startedAt }
        task.progress = { done: count, total: task.progress.total > 0 ? task.progress.total : count }
        const errSuffix = errors.length > 0 ? `，${errors.length} 失败` : ''
        const doneMsg = aborted
            ? `专辑索引重建已中止（已处理 ${count} 首）`
            : `专辑索引重建完成（${count} 首，清理空专辑 ${deletedAlbums} 个，后台刮削 ${queuedCovers} 个封面${errSuffix}）`
        this.emitLog(task, aborted ? 'warn' : 'info', doneMsg)
        return aborted ? 'aborted' : 'done'
    }

    private async runRebuildArtistsTask(task: LibraryTask, signal: AbortSignal): Promise<TaskState> {
        this.emitLog(task, 'info', '开始重建歌手索引')
        const rebuildStats = await this.deps.artistUtil.rebuildFromLibrary({
            signal,
            onProgress: ({ phase, done, total }) => {
                if (this.current !== task) return
                const phaseChanged = task.phase !== phase
                task.phase = phase
                task.progress = { done, total }
                this.emitStatus(task, phaseChanged)
            },
            onLog: (level, message, filePath) => {
                if (this.current !== task) return
                this.emitLog(task, level, message, filePath)
            },
        })

        if (rebuildStats.aborted || this.abortRequested || signal.aborted) {
            task.summary = {
                total: rebuildStats.total,
                pruned: rebuildStats.pruned,
                queuedCovers: 0,
                durationMs: Date.now() - task.startedAt,
            }
            this.emitLog(task, 'warn', '歌手索引重建已中止')
            return 'aborted'
        }

        task.phase = 'enqueue_covers'
        task.progress = { done: rebuildStats.total, total: rebuildStats.total }
        this.emitStatus(task, true)
        const artists = await this.deps.artistUtil.getArtists()
        const queuedCovers = this.deps.artistCoverFetcher.enqueueMissing(artists)
        task.summary = {
            total: rebuildStats.total,
            pruned: rebuildStats.pruned,
            queuedCovers,
            durationMs: Date.now() - task.startedAt,
        }
        this.emitLog(
            task,
            'info',
            `歌手索引重建完成（${rebuildStats.total} 位，清理 ${rebuildStats.pruned} 位，后台刮削 ${queuedCovers} 个头像）`,
        )
        return 'done'
    }

    private async runMergeArtistsTask(
        task: LibraryTask,
        mergeConfig?: MergeArtistsTaskConfig,
    ): Promise<TaskState> {
        if (!mergeConfig?.source || !mergeConfig?.target) {
            task.summary = {
                mergeResult: { status: false, error: 'source and target are required' },
            }
            return 'failed'
        }
        const mergeFn = this.deps.artistUtil.mergeArtists
            ? this.deps.artistUtil.mergeArtists.bind(this.deps.artistUtil)
            : artistUtil.mergeArtists.bind(artistUtil)

        this.emitLog(task, 'info', `开始合并歌手「${mergeConfig.source}」→「${mergeConfig.target}」`)
        const result = await mergeFn({
            sourceIdOrName: mergeConfig.source,
            targetIdOrName: mergeConfig.target,
            writeFileMeta: mergeConfig.writeFileMeta,
            onProgress: ({ phase, done, total }) => {
                if (this.current !== task) return
                const phaseChanged = task.phase !== phase
                task.phase = phase
                task.progress = { done, total }
                this.emitStatus(task, phaseChanged)
            },
        })

        task.summary = {
            mergeResult: result,
            ...(result.writeback
                ? {
                    total: result.writeback.total,
                    updated: result.writeback.updated,
                    skipped: result.writeback.skipped,
                    failed: result.writeback.failed,
                }
                : {}),
            durationMs: Date.now() - task.startedAt,
        }
        if (!result.status) {
            this.emitLog(task, 'warn', `合并歌手未执行：${result.error || 'unknown error'}`)
            return 'failed'
        }
        this.emitLog(
            task,
            'info',
            `歌手合并完成：目标「${result.target?.name || mergeConfig.target}」（回写 ${result.writeback?.updated ?? 0}/${result.writeback?.total ?? 0}）`,
        )
        return 'done'
    }
}

export const libraryTasks = new LibraryTaskExecutor()
