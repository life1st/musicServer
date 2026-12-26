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

const MAX_ESTIMATED_REMAINING_MS = 30 * 60 * 1000

export interface TaskEtaEstimate {
    elapsedMs: number;
    estimatedRemainingMs: number;
    estimatedRemainingSeconds: number;
}

/**
 * Estimates remaining duration for an in-flight library task based on elapsed time
 * and current progress, with conservative per-kind heuristics when progress has not
 * yet produced a reliable rate.
 */
export const estimateTaskRemainingMs = (
    task: Pick<LibraryTask, 'kind' | 'phase' | 'progress' | 'startedAt'>,
    now = Date.now(),
): TaskEtaEstimate => {
    const elapsedMs = Math.max(0, now - task.startedAt)
    const done = Math.max(0, Number(task.progress?.done ?? 0))
    const total = Math.max(0, Number(task.progress?.total ?? 0))

    let rawMs: number
    if (total > 0 && done > 0) {
        const remaining = Math.max(0, total - done)
        if (remaining === 0) {
            rawMs = 2000
        } else {
            const perItemMs = elapsedMs > 0 ? elapsedMs / done : (task.kind === 'merge_artists' ? 600 : 100)
            const tailBufferMs = task.kind === 'merge_artists' && task.phase === 'writeback' ? 2000 : 0
            rawMs = Math.max(1000, Math.round(perItemMs * remaining + tailBufferMs))
        }
    } else if (total > 0) {
        if (task.kind === 'merge_artists') {
            rawMs = total * 600 + 2000
        } else if (isScanKind(task.kind)) {
            rawMs = total * 150
        } else {
            rawMs = total * 20 + 2000
        }
    } else if (task.kind === 'merge_artists') {
        rawMs = 5000
    } else if (isScanKind(task.kind)) {
        rawMs = 15000
    } else {
        rawMs = 5000
    }

    const estimatedRemainingMs = Math.max(1000, Math.min(MAX_ESTIMATED_REMAINING_MS, Math.round(rawMs)))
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
