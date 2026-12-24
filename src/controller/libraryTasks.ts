import { library, type ScanConfig, type ScanLogEntry, type ScanSseEvent, type ScanStatus } from './library'
import { album, type RebuildAlbumsOptions, type RebuildAlbumsResult } from './album'
import { artistUtil, type Artist, type RebuildArtistsOptions } from '../utils/artists'
import { artistCoverFetcher } from '../utils/artistCoverProvider'
import type {
    LibraryTask,
    TaskError,
    TaskKind,
    TaskLogEntry,
    TaskLogLevel,
    TaskProgress,
    TaskSnapshot,
    TaskSseEvent,
    TaskState,
    TaskSummary,
    TaskTrigger,
} from '../types/libraryTask'

const MAX_LOG_BUFFER = 500
const MAX_TASK_ERRORS = 50
const STATUS_BROADCAST_INTERVAL_MS = 250

export interface LibraryTaskDeps {
    library: {
        runScan: (config?: ScanConfig) => Promise<ScanStatus>;
        stopScan: () => void;
        getScanStatus: () => ScanStatus;
        subscribeScanEvents: (subscriber: { onEvent: (ev: ScanSseEvent) => void; onClose: () => void }) => () => void;
    };
    album: {
        createAlbumFromLibrary: (options?: RebuildAlbumsOptions) => Promise<RebuildAlbumsResult>;
    };
    artistUtil: {
        rebuildFromLibrary: (options?: RebuildArtistsOptions) => Promise<{ total: number; pruned: number; aborted?: boolean }>;
        getArtists: () => Promise<Artist[]>;
    };
    artistCoverFetcher: {
        enqueueMissing: (artists: Artist[]) => number;
    };
}

export interface StartTaskOptions {
    trigger?: TaskTrigger;
    scanConfig?: ScanConfig;
}

export type StartTaskResult =
    | { ok: true; task: LibraryTask; done: Promise<LibraryTask> }
    | { ok: false; error: 'busy'; skipped?: boolean; current: LibraryTask }

export type AbortTaskResult =
    | { ok: true; task: LibraryTask }
    | { ok: false; status: 404 | 409; error: string; task?: LibraryTask }

const isScanKind = (kind: TaskKind): boolean => (
    kind === 'scan' || kind === 'sync' || kind === 'prune'
)

const getInitialPhase = (kind: TaskKind): string => {
    switch (kind) {
        case 'rebuild_albums':
            return 'collecting'
        case 'rebuild_artists':
            return 'loading'
        default:
            return 'discovering'
    }
}

const cloneTask = (task: LibraryTask): LibraryTask => ({
    ...task,
    progress: { ...task.progress },
    ...(task.summary ? { summary: { ...task.summary } } : {}),
    ...(task.errors ? { errors: task.errors.map(err => ({ ...err })) } : {}),
})

const mapScanProgress = (kind: TaskKind, status: ScanStatus, finished = false): TaskProgress => {
    if (kind === 'prune') {
        if (finished) {
            return { done: status.pruned, total: status.pruned }
        }
        if (status.phase === 'compacting') {
            return { done: status.discovered, total: status.discovered }
        }
        if (status.phase === 'pruning') {
            return { done: status.pruned, total: 0 }
        }
        return { done: status.discovered, total: 0 }
    }

    if (finished) {
        return { done: status.processed, total: status.queued }
    }
    if (status.phase === 'discovering') {
        return { done: status.discovered, total: 0 }
    }
    if (status.phase === 'pruning') {
        return { done: status.pruned, total: 0 }
    }
    if (status.phase === 'compacting') {
        return { done: status.queued, total: status.queued }
    }
    return { done: status.processed, total: status.queued }
}

const mapScanSummary = (status: ScanStatus, durationMs: number): TaskSummary => ({
    discovered: status.discovered,
    queued: status.queued,
    processed: status.processed,
    added: status.added,
    updated: status.updated,
    skipped: status.skipped,
    pruned: status.pruned,
    failed: status.failed,
    durationMs: status.lastDurationMs ?? durationMs,
})

const resolveScanConfig = (kind: TaskKind, scanConfig?: ScanConfig): ScanConfig => {
    const base: ScanConfig = {
        skipExist: true,
        skipDeleted: true,
        checkModified: true,
    }
    if (scanConfig) {
        for (const [key, value] of Object.entries(scanConfig)) {
            if (value !== undefined) {
                ;(base as Record<string, unknown>)[key] = value
            }
        }
    }
    if (kind === 'prune') {
        return {
            ...base,
            pruneOnly: true,
            pruneMissing: true,
            checkModified: false,
        }
    }
    if (kind === 'sync') {
        return {
            ...base,
            pruneOnly: false,
            pruneMissing: true,
        }
    }
    return {
        ...base,
        pruneOnly: false,
        pruneMissing: false,
    }
}

export class LibraryTaskExecutor {
    private deps: LibraryTaskDeps
    private current: LibraryTask | null = null
    private last: LibraryTask | null = null
    private activePromise: Promise<LibraryTask> | null = null
    private activeAbortController: AbortController | null = null
    private abortRequested = false
    private taskSeq = 0
    private logSeq = 0
    private logBuffer: TaskLogEntry[] = []
    private lastStatusBroadcastAt = 0
    private subscribers = new Set<{ onEvent: (ev: TaskSseEvent) => void; onClose: () => void }>()

    constructor(deps?: Partial<LibraryTaskDeps>) {
        this.deps = {
            library: deps?.library ?? library,
            album: deps?.album ?? album,
            artistUtil: deps?.artistUtil ?? artistUtil,
            artistCoverFetcher: deps?.artistCoverFetcher ?? artistCoverFetcher,
        }
    }

    private emitEvent(ev: TaskSseEvent): void {
        for (const sub of Array.from(this.subscribers)) {
            try {
                sub.onEvent(ev)
            } catch {
                // ignore broken client write
            }
        }
    }

    private emitStatus(task: LibraryTask, force = false): void {
        const now = Date.now()
        if (!force && now - this.lastStatusBroadcastAt < STATUS_BROADCAST_INTERVAL_MS) {
            return
        }
        this.lastStatusBroadcastAt = now
        this.emitEvent({
            event: 'task.status',
            data: { task: cloneTask(task) },
        })
    }

    private emitLog(
        task: LibraryTask,
        level: TaskLogLevel,
        message: string,
        filePath?: string,
        phase?: string,
        ts?: number,
    ): void {
        const entry: TaskLogEntry = {
            id: ++this.logSeq,
            taskId: task.taskId,
            kind: task.kind,
            ts: ts ?? Date.now(),
            level,
            phase: phase ?? task.phase,
            message,
            ...(filePath ? { path: filePath } : {}),
        }
        this.logBuffer.push(entry)
        if (this.logBuffer.length > MAX_LOG_BUFFER) {
            this.logBuffer.splice(0, this.logBuffer.length - MAX_LOG_BUFFER)
        }
        this.emitEvent({
            event: 'task.log',
            id: entry.id,
            data: { entry },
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
        const normalizedAfterId = Number.isFinite(afterId) && afterId > 0 ? Math.floor(afterId) : 0
        const activeOrLastId = this.current?.taskId ?? this.last?.taskId ?? null
        const taskChanged = Boolean(clientTaskId && activeOrLastId && clientTaskId !== activeOrLastId)
        const reset = normalizedAfterId <= 0 || normalizedAfterId > this.logSeq || taskChanged

        if (reset) {
            return {
                current: this.getCurrent(),
                last: this.getLast(),
                logs: this.logBuffer.slice(),
                latestLogId: this.logSeq,
                reset: true,
                truncated: false,
            }
        }

        const logs = this.logBuffer.filter(item => item.id > normalizedAfterId)
        const truncated = this.logBuffer.length > 0 && this.logBuffer[0].id > normalizedAfterId + 1
        return {
            current: this.getCurrent(),
            last: this.getLast(),
            logs,
            latestLogId: this.logSeq,
            reset: false,
            truncated,
        }
    }

    subscribe(subscriber: { onEvent: (ev: TaskSseEvent) => void; onClose: () => void }): () => void {
        this.subscribers.add(subscriber)
        return () => {
            this.subscribers.delete(subscriber)
        }
    }

    closeSseClients(): void {
        const clients = Array.from(this.subscribers)
        this.subscribers.clear()
        for (const client of clients) {
            try {
                client.onClose()
            } catch {
                // ignore close errors
            }
        }
    }

    waitForCurrent(): Promise<LibraryTask | null> {
        return this.activePromise ?? Promise.resolve(this.getLast())
    }

    start(kind: TaskKind, options: StartTaskOptions = {}): StartTaskResult {
        const trigger: TaskTrigger = options.trigger ?? 'user'
        if (this.current) {
            const current = cloneTask(this.current)
            if (trigger === 'schedule') {
                return { ok: false, error: 'busy', skipped: true, current }
            }
            return { ok: false, error: 'busy', current }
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
            startedAt,
        }

        const abortController = new AbortController()
        this.current = task
        this.activeAbortController = abortController
        this.abortRequested = false
        this.logBuffer = []
        this.lastStatusBroadcastAt = 0

        this.emitStatus(task, true)

        const done = this.executeTask(task, abortController.signal, options.scanConfig)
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
    ): Promise<LibraryTask> {
        let finalState: TaskState = 'done'
        try {
            if (isScanKind(task.kind)) {
                const effectiveConfig = resolveScanConfig(task.kind, scanConfig)
                const unsubscribe = this.deps.library.subscribeScanEvents({
                    onEvent: (ev) => {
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
                    },
                    onClose: () => {},
                })

                try {
                    const finalStatus = await this.deps.library.runScan(effectiveConfig)
                    task.summary = mapScanSummary(finalStatus, Date.now() - task.startedAt)
                    task.errors = finalStatus.errors.slice(-MAX_TASK_ERRORS)
                    if (finalStatus.skippedPruneReason) {
                        task.skippedPruneReason = finalStatus.skippedPruneReason
                    } else {
                        delete task.skippedPruneReason
                    }
                    task.progress = mapScanProgress(task.kind, finalStatus, true)
                    finalState = (this.abortRequested || signal.aborted) ? 'aborted' : 'done'
                } finally {
                    unsubscribe()
                }
            } else if (task.kind === 'rebuild_albums') {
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
                    finalState = 'failed'
                    task.errors = [{ path: 'album', error: reason }]
                    this.emitLog(task, 'error', `专辑索引重建跳过：${reason}`)
                } else {
                    const aborted = Boolean(res.aborted || this.abortRequested || signal.aborted)
                    const count = res.count ?? 0
                    const deletedAlbums = res.deleteAlbumsCount ?? 0
                    const errors: TaskError[] = (res.errors || []).slice(-MAX_TASK_ERRORS)
                    task.errors = errors
                    task.summary = {
                        count,
                        total: count,
                        deletedAlbums,
                        failed: errors.length,
                        durationMs: Date.now() - task.startedAt,
                    }
                    task.progress = {
                        done: count,
                        total: task.progress.total > 0 ? task.progress.total : count,
                    }
                    finalState = aborted ? 'aborted' : 'done'
                    this.emitLog(
                        task,
                        aborted ? 'warn' : 'info',
                        aborted
                            ? `专辑索引重建已中止（已处理 ${count} 首）`
                            : `专辑索引重建完成（${count} 首，清理空专辑 ${deletedAlbums} 个${errors.length > 0 ? `，${errors.length} 失败` : ''}）`,
                    )
                }
            } else if (task.kind === 'rebuild_artists') {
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
                    finalState = 'aborted'
                    this.emitLog(task, 'warn', '歌手索引重建已中止')
                } else {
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
                    finalState = 'done'
                    this.emitLog(
                        task,
                        'info',
                        `歌手索引重建完成（${rebuildStats.total} 位，清理 ${rebuildStats.pruned} 位，后台刮削 ${queuedCovers} 个头像）`,
                    )
                }
            }
        } catch (err: any) {
            if (this.abortRequested || signal.aborted) {
                finalState = 'aborted'
                this.emitLog(task, 'warn', '任务已中止')
            } else {
                const msg = err?.message || String(err)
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
            this.emitEvent({
                event: 'task.done',
                data: { task: completed },
            })
        }
        return this.last!
    }
}

export const libraryTasks = new LibraryTaskExecutor()
