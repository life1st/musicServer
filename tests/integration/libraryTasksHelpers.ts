import type { ScanConfig, ScanSseEvent, ScanStatus } from '../../src/controller/library'

export const makeDeferred = <T = void>() => {
    let resolve!: (value: T | PromiseLike<T>) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

export const makeScanStatus = (overrides: Partial<ScanStatus> = {}): ScanStatus => ({
    scanId: 'scan-1',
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
    workerCount: 1,
    startedAt: Date.now(),
    lastFinishedAt: Date.now(),
    lastDurationMs: 12,
    waiting: [],
    errors: [],
    ...overrides,
})

export const createStubDeps = () => {
    const scanSubscribers = new Set<{ onEvent: (ev: ScanSseEvent) => void; onClose: () => void }>()
    const recordedScanConfigs: ScanConfig[] = []
    let stopScanCalls = 0
    let enqueueCalls = 0
    let albumCalls = 0
    let artistCalls = 0

    const emitScanEvent = (ev: ScanSseEvent) => {
        for (const sub of Array.from(scanSubscribers)) {
            sub.onEvent(ev)
        }
    }

    const deps = {
        library: {
            runScan: async (config: ScanConfig = {}) => {
                recordedScanConfigs.push(config)
                const startedAt = Date.now()
                emitScanEvent({
                    event: 'status',
                    data: makeScanStatus({ isScanning: true, phase: 'discovering', discovered: 3, startedAt }),
                })
                emitScanEvent({
                    event: 'log',
                    id: 1,
                    data: {
                        id: 1,
                        scanId: 'scan-1',
                        ts: startedAt,
                        level: 'info',
                        phase: 'discovering',
                        message: 'Discovered 3 tracks',
                    },
                })
                emitScanEvent({
                    event: 'status',
                    data: makeScanStatus({
                        isScanning: true,
                        phase: 'parsing',
                        discovered: 3,
                        queued: 2,
                        processed: 2,
                        added: 1,
                        updated: 1,
                        skipped: 1,
                        startedAt,
                    }),
                })
                const finalStatus = makeScanStatus({
                    isScanning: false,
                    phase: 'idle',
                    discovered: 3,
                    queued: 2,
                    processed: 2,
                    added: 1,
                    updated: 1,
                    skipped: 1,
                    pruned: config.pruneMissing ? 2 : 0,
                    startedAt,
                    lastFinishedAt: Date.now(),
                    lastDurationMs: 25,
                })
                emitScanEvent({ event: 'status', data: finalStatus })
                emitScanEvent({ event: 'done', data: finalStatus })
                return finalStatus
            },
            stopScan: () => {
                stopScanCalls++
            },
            getScanStatus: () => makeScanStatus(),
            subscribeScanEvents: (sub: { onEvent: (ev: ScanSseEvent) => void; onClose: () => void }) => {
                scanSubscribers.add(sub)
                return () => {
                    scanSubscribers.delete(sub)
                }
            },
        },
        album: {
            createAlbumFromLibrary: async (opts?: {
                onProgress?: (p: { phase: string; done: number; total: number }) => void
                onLog?: (level: string, msg: string) => void
                signal?: AbortSignal
            }) => {
                albumCalls++
                opts?.onProgress?.({ phase: 'collecting', done: 5, total: 0 })
                opts?.onLog?.('info', 'collected 5')
                opts?.onProgress?.({ phase: 'rebuilding', done: 5, total: 5 })
                return { skipped: false, aborted: false, count: 5, deleteAlbumsCount: 1, errors: [] }
            },
        },
        artistUtil: {
            rebuildFromLibrary: async (opts?: {
                onProgress?: (p: { phase: string; done: number; total: number }) => void
                signal?: AbortSignal
            }) => {
                artistCalls++
                opts?.onProgress?.({ phase: 'loading', done: 0, total: 0 })
                opts?.onProgress?.({ phase: 'building', done: 4, total: 4 })
                return { total: 4, pruned: 1 }
            },
            getArtists: async () => [{ artistId: 'a1', name: 'Tester', pinyin: 'tester' }],
        },
        artistCoverFetcher: {
            enqueueMissing: () => {
                enqueueCalls++
                return 2
            },
        },
    }

    return {
        deps,
        emitScanEvent,
        getStats: () => ({
            recordedScanConfigs,
            stopScanCalls,
            enqueueCalls,
            albumCalls,
            artistCalls,
            scanSubscriberCount: scanSubscribers.size,
        }),
    }
}
