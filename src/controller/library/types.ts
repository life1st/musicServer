import fs from 'fs/promises'
import path from 'path'
import { COVER_DIR } from '../../utils/path'
import type { Music } from '../../types/Music'

export const BATCH_SIZE = 50
export const WORKER_TASK_TIMEOUT_MS = 30_000
export const MAX_WORKER_RESTARTS = 20
export const WORKER_MAX_OLD_GEN_MB = 256
export const MAX_STATUS_ERRORS = 50
export const MAX_LOG_BUFFER = 500
export const MAX_PRUNE_PREVIEW_SAMPLES = 20
export const STATUS_BROADCAST_INTERVAL_MS = 250
export const DETAILED_LOG_THRESHOLD = 200
export const DEFAULT_DIR_CONCURRENCY = 8
export const DEFAULT_STAT_CONCURRENCY = 16
export const LYRIC_DELETE_CONCURRENCY = 8

export type ScanPhase = 'idle' | 'discovering' | 'parsing' | 'pruning' | 'compacting'
export type ScanLogLevel = 'info' | 'warn' | 'error'

export interface ScanLogEntry {
    id: number;
    scanId: string;
    ts: number;
    level: ScanLogLevel;
    phase: ScanPhase;
    message: string;
    path?: string;
}

export interface ScanSseEvent {
    event: 'snapshot' | 'status' | 'log' | 'done';
    id?: number;
    data: unknown;
}

export interface ScanSnapshot {
    status: ScanStatus;
    logs: ScanLogEntry[];
    reset: boolean;
    truncated: boolean;
    latestLogId: number;
}

export interface ScanConfig {
    skipExist?: boolean;
    skipDeleted?: boolean;
    checkModified?: boolean;
    pruneMissing?: boolean;
    pruneOnly?: boolean;
    workerCount?: number;
    dirConcurrency?: number;
    statConcurrency?: number;
    musicDir?: string;
}

export interface ScanStatus {
    scanId: string | null;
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
    skippedPruneReason?: string;
}

export type PruneReason = 'ignored' | 'missing' | 'corrupt'

export interface PruneCandidate {
    id: string;
    albumId?: string;
    reason: PruneReason;
}

export interface PruneMetaEntry {
    id: string;
    albumId?: string;
}

export interface ComputePruneCandidatesOptions {
    musicDir: string;
    extraIgnore?: Set<string>;
    rootReadable: boolean;
    dirErrorsCount: number;
    pruneMissing: boolean;
}

export interface ComputePruneCandidatesResult {
    toRemove: Map<string, PruneCandidate>;
    counts: {
        ignored: number;
        corrupt: number;
        missing: number;
    };
    skippedReason?: string;
}

export interface ScanQueueItem {
    musicPath: string;
    fallbackCoverPath?: string;
    stat?: { size: number; mtimeMs: number };
    existingId?: string;
    existingAlbumId?: string;
}

export interface PendingPersistItem {
    music: Music;
    existingId?: string;
    existingAlbumId?: string;
}

export const createInitialStatus = (): ScanStatus => ({
    scanId: null,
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

export const formatDisplayPath = (targetPath: string, rootDir: string): string => {
    const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath))
    if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        return rel
    }
    return targetPath
}

export const loadKnownAlbumCovers = async (): Promise<Set<string>> => {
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
