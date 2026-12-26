import { describe, it, expect } from 'vitest'
import type { ScanStatus } from '../../src/controller/library'
import type { LibraryTask } from '../../src/types/libraryTask'
import {
    cloneTask,
    estimateTaskRemainingMs,
    getInitialPhase,
    isScanKind,
    mapScanProgress,
    mapScanSummary,
    resolveScanConfig,
} from '../../src/controller/libraryTasks/mappers'

function makeScanStatus(overrides: Partial<ScanStatus> = {}): ScanStatus {
    return {
        scanId: 'scan-1',
        isScanning: true,
        phase: 'parsing',
        discovered: 100,
        queued: 40,
        processed: 25,
        added: 10,
        updated: 5,
        skipped: 8,
        pruned: 3,
        failed: 2,
        workerCount: 2,
        startedAt: 1000,
        lastFinishedAt: null,
        lastDurationMs: null,
        waiting: [],
        errors: [],
        ...overrides,
    }
}

describe('libraryTasks mappers', () => {
    it('isScanKind identifies scan/sync/prune only', () => {
        expect(isScanKind('scan')).toBe(true)
        expect(isScanKind('sync')).toBe(true)
        expect(isScanKind('prune')).toBe(true)
        expect(isScanKind('rebuild_albums')).toBe(false)
        expect(isScanKind('rebuild_artists')).toBe(false)
    })

    it('getInitialPhase maps each task kind to its starting phase', () => {
        expect(getInitialPhase('rebuild_albums')).toBe('collecting')
        expect(getInitialPhase('rebuild_artists')).toBe('loading')
        expect(getInitialPhase('scan')).toBe('discovering')
        expect(getInitialPhase('sync')).toBe('discovering')
        expect(getInitialPhase('prune')).toBe('discovering')
    })

    it('cloneTask deep-clones progress, summary, and errors arrays', () => {
        const task: LibraryTask = {
            taskId: 't1',
            kind: 'scan',
            trigger: 'user',
            state: 'done',
            phase: 'idle',
            progress: { done: 10, total: 10 },
            summary: { added: 4, failed: 1 },
            errors: [{ path: '/a.mp3', error: 'boom' }],
            startedAt: 100,
            finishedAt: 200,
        }
        const cloned = cloneTask(task)
        expect(cloned).toEqual(task)
        expect(cloned).not.toBe(task)
        expect(cloned.progress).not.toBe(task.progress)
        expect(cloned.summary).not.toBe(task.summary)
        expect(cloned.errors).not.toBe(task.errors)
        expect(cloned.errors![0]).not.toBe(task.errors![0])

        cloned.progress.done = 999
        cloned.summary!.added = 999
        cloned.errors![0].error = 'changed'
        expect(task.progress.done).toBe(10)
        expect(task.summary!.added).toBe(4)
        expect(task.errors![0].error).toBe('boom')
    })

    it('mapScanProgress handles prune and scan/sync phases accurately', () => {
        expect(mapScanProgress('prune', makeScanStatus({ phase: 'discovering' }), false))
            .toEqual({ done: 100, total: 0 })
        expect(mapScanProgress('prune', makeScanStatus({ phase: 'pruning' }), false))
            .toEqual({ done: 3, total: 0 })
        expect(mapScanProgress('prune', makeScanStatus({ phase: 'compacting' }), false))
            .toEqual({ done: 100, total: 100 })
        expect(mapScanProgress('prune', makeScanStatus({ phase: 'idle' }), true))
            .toEqual({ done: 3, total: 3 })

        expect(mapScanProgress('scan', makeScanStatus({ phase: 'discovering' }), false))
            .toEqual({ done: 100, total: 0 })
        expect(mapScanProgress('scan', makeScanStatus({ phase: 'parsing' }), false))
            .toEqual({ done: 25, total: 40 })
        expect(mapScanProgress('scan', makeScanStatus({ phase: 'pruning' }), false))
            .toEqual({ done: 3, total: 0 })
        expect(mapScanProgress('scan', makeScanStatus({ phase: 'compacting' }), false))
            .toEqual({ done: 40, total: 40 })
        expect(mapScanProgress('sync', makeScanStatus({ phase: 'idle' }), true))
            .toEqual({ done: 25, total: 40 })
    })

    it('mapScanSummary prefers status.lastDurationMs and falls back to durationMs arg', () => {
        expect(mapScanSummary(makeScanStatus({ lastDurationMs: 1234 }), 9999)).toEqual({
            discovered: 100,
            queued: 40,
            processed: 25,
            added: 10,
            updated: 5,
            skipped: 8,
            pruned: 3,
            failed: 2,
            durationMs: 1234,
        })
        expect(mapScanSummary(makeScanStatus({ lastDurationMs: null }), 5678).durationMs).toBe(5678)
    })

    it('resolveScanConfig applies defaults, overrides, and kind-specific flags', () => {
        expect(resolveScanConfig('scan')).toEqual({
            skipExist: true,
            skipDeleted: true,
            checkModified: true,
            pruneOnly: false,
            pruneMissing: false,
        })
        expect(resolveScanConfig('sync', { skipExist: false, workerCount: undefined })).toEqual({
            skipExist: false,
            skipDeleted: true,
            checkModified: true,
            pruneOnly: false,
            pruneMissing: true,
        })
        expect(resolveScanConfig('prune', { checkModified: true, pruneOnly: false })).toEqual({
            skipExist: true,
            skipDeleted: true,
            checkModified: false,
            pruneOnly: true,
            pruneMissing: true,
        })
    })

    it('estimateTaskRemainingMs computes rate-based and heuristic ETAs', () => {
        // Rate-based: 4 of 10 done in 4000ms -> 6 remaining * 1000ms + 2000ms merge rebuild buffer = 8000ms
        expect(
            estimateTaskRemainingMs(
                {
                    kind: 'merge_artists',
                    phase: 'writeback',
                    progress: { done: 4, total: 10 },
                    startedAt: 1000,
                },
                5000,
            ),
        ).toEqual({
            elapsedMs: 4000,
            estimatedRemainingMs: 8000,
            estimatedRemainingSeconds: 8,
        })

        // Heuristic when total known but done === 0
        expect(
            estimateTaskRemainingMs(
                {
                    kind: 'merge_artists',
                    phase: 'writeback',
                    progress: { done: 0, total: 5 },
                    startedAt: 1000,
                },
                1200,
            ),
        ).toEqual({
            elapsedMs: 200,
            estimatedRemainingMs: 5000,
            estimatedRemainingSeconds: 5,
        })

        // Fallback when total === 0
        const scanEta = estimateTaskRemainingMs(
            {
                kind: 'scan',
                phase: 'discovering',
                progress: { done: 0, total: 0 },
                startedAt: 1000,
            },
            2000,
        )
        expect(scanEta.estimatedRemainingMs).toBe(15000)
        expect(scanEta.estimatedRemainingSeconds).toBe(15)
    })
})
