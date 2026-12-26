export type TaskKind =
    | 'scan'
    | 'sync'
    | 'prune'
    | 'rebuild_albums'
    | 'rebuild_artists'
    | 'merge_artists'
export type TaskTrigger = 'user' | 'schedule'
export type TaskState = 'queued' | 'running' | 'done' | 'failed' | 'aborted'

export interface TaskProgress {
    done: number;
    total: number;
}

export interface TaskSummary {
    discovered?: number;
    queued?: number;
    processed?: number;
    added?: number;
    updated?: number;
    skipped?: number;
    pruned?: number;
    failed?: number;
    total?: number;
    count?: number;
    deletedAlbums?: number;
    queuedCovers?: number;
    durationMs?: number;
    [k: string]: unknown;
}

export interface TaskError {
    path: string;
    error: string;
}

export interface LibraryTask {
    taskId: string;
    kind: TaskKind;
    trigger: TaskTrigger;
    state: TaskState;
    phase: string;
    progress: TaskProgress;
    summary?: TaskSummary;
    errors?: TaskError[];
    skippedPruneReason?: string;
    startedAt: number;
    finishedAt?: number;
}

export type TaskLogLevel = 'info' | 'warn' | 'error'

export interface TaskLogEntry {
    id: number;
    taskId: string;
    kind: TaskKind;
    ts: number;
    level: TaskLogLevel;
    phase: string;
    message: string;
    path?: string;
}

export interface TaskSnapshot {
    current: LibraryTask | null;
    last: LibraryTask | null;
    logs: TaskLogEntry[];
    latestLogId: number;
    reset: boolean;
    truncated: boolean;
}

export interface TaskSseEvent {
    event: 'snapshot' | 'task.status' | 'task.log' | 'task.done';
    id?: number;
    data: unknown;
}

export interface PrunePreview {
    missing: number;
    ignored: number;
    corrupt: number;
    total: number;
    discovered: number;
    skippedReason?: string;
    samples: string[];
}

export const TASK_KINDS: readonly TaskKind[] = [
    'scan',
    'sync',
    'prune',
    'rebuild_albums',
    'rebuild_artists',
    'merge_artists',
] as const

export const isTaskKind = (value: unknown): value is TaskKind => {
    return typeof value === 'string' && (TASK_KINDS as readonly string[]).includes(value)
}
