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
        default:
            return 'discovering'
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
