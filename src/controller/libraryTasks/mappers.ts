import type { ScanConfig, ScanStatus } from '../library'
import type {
    LibraryTask,
    TaskKind,
    TaskProgress,
    TaskSummary,
} from '../../types/libraryTask'

export const isScanKind = (kind: TaskKind): boolean => (
    kind === 'scan' || kind === 'sync' || kind === 'prune'
)

export const getInitialPhase = (kind: TaskKind): string => {
    switch (kind) {
        case 'rebuild_albums':
            return 'collecting'
        case 'rebuild_artists':
            return 'loading'
        case 'merge_artists':
            return 'writeback'
        default:
            return 'discovering'
    }
}

const MIN_ESTIMATED_REMAINING_MS = 1000
const MAX_ESTIMATED_REMAINING_MS = 30 * 60 * 1000
const FINALIZING_REMAINING_MS = 2000
const MERGE_ARTISTS_TAIL_BUFFER_MS = 2000
const MERGE_ARTISTS_PER_ITEM_MS = 600
const DEFAULT_PER_ITEM_MS = 100
const SCAN_UNSTARTED_PER_ITEM_MS = 150
const DEFAULT_UNSTARTED_PER_ITEM_MS = 20
const SCAN_UNKNOWN_TOTAL_MS = 15_000
const DEFAULT_UNKNOWN_TOTAL_MS = 5000

export interface TaskEtaEstimate {
    elapsedMs: number;
    estimatedRemainingMs: number;
    estimatedRemainingSeconds: number;
}

const getFallbackPerItemMs = (kind: TaskKind): number => {
    if (kind === 'merge_artists') {
        return MERGE_ARTISTS_PER_ITEM_MS
    }
    return DEFAULT_PER_ITEM_MS
}

const estimateRawRemainingMs = (
    kind: TaskKind,
    phase: string,
    done: number,
    total: number,
    elapsedMs: number,
): number => {
    if (total > 0 && done > 0) {
        const remaining = Math.max(0, total - done)
        if (remaining === 0) {
            return FINALIZING_REMAINING_MS
        }
        const perItemMs = elapsedMs > 0 ? elapsedMs / done : getFallbackPerItemMs(kind)
        const tailBufferMs = kind === 'merge_artists' && phase === 'writeback'
            ? MERGE_ARTISTS_TAIL_BUFFER_MS
            : 0
        return Math.max(MIN_ESTIMATED_REMAINING_MS, Math.round(perItemMs * remaining + tailBufferMs))
    }
    if (total > 0) {
        if (kind === 'merge_artists') {
            return total * MERGE_ARTISTS_PER_ITEM_MS + MERGE_ARTISTS_TAIL_BUFFER_MS
        }
        if (isScanKind(kind)) {
            return total * SCAN_UNSTARTED_PER_ITEM_MS
        }
        return total * DEFAULT_UNSTARTED_PER_ITEM_MS + FINALIZING_REMAINING_MS
    }
    if (isScanKind(kind)) {
        return SCAN_UNKNOWN_TOTAL_MS
    }
    return DEFAULT_UNKNOWN_TOTAL_MS
}

export const estimateTaskRemainingMs = (
    task: Pick<LibraryTask, 'kind' | 'phase' | 'progress' | 'startedAt'>,
    now = Date.now(),
): TaskEtaEstimate => {
    const elapsedMs = Math.max(0, now - task.startedAt)
    const done = Math.max(0, Number(task.progress?.done ?? 0))
    const total = Math.max(0, Number(task.progress?.total ?? 0))
    const rawMs = estimateRawRemainingMs(task.kind, task.phase, done, total, elapsedMs)
    const estimatedRemainingMs = Math.max(
        MIN_ESTIMATED_REMAINING_MS,
        Math.min(MAX_ESTIMATED_REMAINING_MS, Math.round(rawMs)),
    )
    return {
        elapsedMs,
        estimatedRemainingMs,
        estimatedRemainingSeconds: Math.max(1, Math.ceil(estimatedRemainingMs / 1000)),
    }
}

export const cloneTask = (task: LibraryTask): LibraryTask => ({
    ...task,
    progress: { ...task.progress },
    ...(task.summary ? { summary: { ...task.summary } } : {}),
    ...(task.errors ? { errors: task.errors.map(err => ({ ...err })) } : {}),
})

export const mapScanProgress = (kind: TaskKind, status: ScanStatus, finished = false): TaskProgress => {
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

export const mapScanSummary = (status: ScanStatus, durationMs: number): TaskSummary => ({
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

export const resolveScanConfig = (kind: TaskKind, scanConfig?: ScanConfig): ScanConfig => {
    const base: ScanConfig = {
        skipExist: true,
        skipDeleted: true,
        checkModified: true,
    }
    if (scanConfig) {
        for (const [key, value] of Object.entries(scanConfig)) {
            if (value !== undefined) {
                (base as Record<string, unknown>)[key] = value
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
