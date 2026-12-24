import assert from 'assert'
import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import Koa from 'koa'
import Router from '@koa/router'
import bodyParser from 'koa-bodyparser'
import type { ScanConfig, ScanSseEvent, ScanStatus } from '../src/controller/library'
import type { TaskSseEvent } from '../src/types/libraryTask'

const runTest = async (name: string, fn: () => void | Promise<void>) => {
    await fn()
    console.log(`PASS: ${name}`)
}

const makeDeferred = <T = void>() => {
    let resolve!: (value: T | PromiseLike<T>) => void
    let reject!: (reason?: unknown) => void
    const promise = new Promise<T>((res, rej) => {
        resolve = res
        reject = rej
    })
    return { promise, resolve, reject }
}

const makeScanStatus = (overrides: Partial<ScanStatus> = {}): ScanStatus => ({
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

const createStubDeps = () => {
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
            createAlbumFromLibrary: async (opts?: any) => {
                albumCalls++
                opts?.onProgress?.({ phase: 'collecting', done: 5, total: 0 })
                opts?.onLog?.('info', 'collected 5')
                opts?.onProgress?.({ phase: 'rebuilding', done: 5, total: 5 })
                return { skipped: false, aborted: false, count: 5, deleteAlbumsCount: 1, errors: [] }
            },
        },
        artistUtil: {
            rebuildFromLibrary: async (opts?: any) => {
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

const main = async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-tasks-test-'))
    const configDir = path.join(tmpRoot, 'config')
    const musicDir = path.join(tmpRoot, 'music')
    await fs.mkdir(musicDir, { recursive: true })

    process.env.NODE_ENV = 'test'
    process.env.MUSIC_SERVER_CONFIG_DIR = configDir
    process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

    const { LibraryTaskExecutor, libraryTasks } = require('../src/controller/libraryTasks') as typeof import('../src/controller/libraryTasks')
    const { libraryTasksApiRoute } = require('../src/routers/apis/libraryTasksApi') as typeof import('../src/routers/apis/libraryTasksApi')
    const { libraryApiRoute } = require('../src/routers/apis/libraryApi') as typeof import('../src/routers/apis/libraryApi')
    const { albumApiRoute } = require('../src/routers/apis/albumApi') as typeof import('../src/routers/apis/albumApi')
    const { artistsApiRoute } = require('../src/routers/apis/artistsApi') as typeof import('../src/routers/apis/artistsApi')
    const { libraryModel } = require('../src/model/libraryModel') as typeof import('../src/model/libraryModel')
    const { AlbumModel } = require('../src/model/albumModel') as typeof import('../src/model/albumModel')
    const { Album } = require('../src/controller/album') as typeof import('../src/controller/album')
    const { ArtistsUtil } = require('../src/utils/artists') as typeof import('../src/utils/artists')
    const { library, computePruneCandidates } = require('../src/controller/library') as typeof import('../src/controller/library')
    const { album } = require('../src/controller/album') as typeof import('../src/controller/album')
    const { artistUtil } = require('../src/utils/artists') as typeof import('../src/utils/artists')
    const { artistCoverFetcher } = require('../src/utils/artistCoverProvider') as typeof import('../src/utils/artistCoverProvider')

    try {
        await runTest('LibraryTaskExecutor: kind routing for scan, sync, prune, rebuild_albums, rebuild_artists', async () => {
            const { deps, getStats } = createStubDeps()
            const executor = new LibraryTaskExecutor(deps)

            const s = executor.start('scan')
            assert.ok(s.ok)
            const sDone = await s.done
            assert.strictEqual(sDone.state, 'done')
            assert.strictEqual(sDone.kind, 'scan')
            assert.strictEqual(sDone.trigger, 'user')
            assert.strictEqual(sDone.summary?.added, 1)
            assert.strictEqual(sDone.summary?.pruned, 0)

            const sync = executor.start('sync')
            assert.ok(sync.ok)
            const syncDone = await sync.done
            assert.strictEqual(syncDone.summary?.pruned, 2)

            const prune = executor.start('prune')
            assert.ok(prune.ok)
            await prune.done

            const configs = getStats().recordedScanConfigs
            assert.strictEqual(configs.length, 3)
            assert.strictEqual(configs[0].pruneMissing, false)
            assert.strictEqual(configs[0].pruneOnly, false)
            assert.strictEqual(configs[1].pruneMissing, true)
            assert.strictEqual(configs[1].pruneOnly, false)
            assert.strictEqual(configs[2].pruneOnly, true)
            assert.strictEqual(configs[2].pruneMissing, true)
            assert.strictEqual(configs[2].checkModified, false)

            const alb = executor.start('rebuild_albums')
            assert.ok(alb.ok)
            const albDone = await alb.done
            assert.strictEqual(albDone.state, 'done')
            assert.strictEqual(albDone.summary?.count, 5)
            assert.strictEqual(albDone.summary?.deletedAlbums, 1)

            const art = executor.start('rebuild_artists')
            assert.ok(art.ok)
            const artDone = await art.done
            assert.strictEqual(artDone.state, 'done')
            assert.strictEqual(artDone.summary?.total, 4)
            assert.strictEqual(artDone.summary?.pruned, 1)
            assert.strictEqual(artDone.summary?.queuedCovers, 2)
            assert.strictEqual(getStats().enqueueCalls, 1)
            assert.strictEqual(getStats().scanSubscriberCount, 0)
        })

        await runTest('LibraryTaskExecutor: mutex rejects concurrent user task and skips schedule task when busy', async () => {
            const gate = makeDeferred<void>()
            const { deps, getStats } = createStubDeps()
            deps.album.createAlbumFromLibrary = async () => {
                await gate.promise
                return { skipped: false, aborted: false, count: 1, deleteAlbumsCount: 0, errors: [] }
            }
            const executor = new LibraryTaskExecutor(deps)

            const first = executor.start('rebuild_albums', { trigger: 'user' })
            assert.ok(first.ok)

            const second = executor.start('scan', { trigger: 'user' })
            assert.strictEqual(second.ok, false)
            if (!second.ok) {
                assert.strictEqual(second.error, 'busy')
                assert.strictEqual(second.current.taskId, first.task.taskId)
                assert.strictEqual(second.current.kind, 'rebuild_albums')
                assert.ok(!second.skipped)
            }

            const scheduled = executor.start('scan', { trigger: 'schedule' })
            assert.strictEqual(scheduled.ok, false)
            if (!scheduled.ok) {
                assert.strictEqual(scheduled.error, 'busy')
                assert.strictEqual(scheduled.skipped, true)
                assert.strictEqual(scheduled.current.taskId, first.task.taskId)
            }

            gate.resolve()
            await first.done
            assert.strictEqual(getStats().recordedScanConfigs.length, 0)

            const scheduledIdle = executor.start('scan', { trigger: 'schedule' })
            assert.ok(scheduledIdle.ok)
            const done = await scheduledIdle.done
            assert.strictEqual(done.trigger, 'schedule')
            assert.strictEqual(done.state, 'done')
        })

        await runTest('LibraryTaskExecutor: abort stops scan & rebuild tasks and sets state=aborted', async () => {
            // 1. Abort scan kind
            const scanGate = makeDeferred<void>()
            const scanStub = createStubDeps()
            scanStub.deps.library.runScan = async () => {
                await scanGate.promise
                return makeScanStatus({ isScanning: false, phase: 'idle' })
            }
            scanStub.deps.library.stopScan = () => {
                scanGate.resolve()
            }
            const scanExec = new LibraryTaskExecutor(scanStub.deps)
            const missingAbort = scanExec.abort('no-such-id')
            assert.strictEqual(missingAbort.ok, false)
            if (!missingAbort.ok) assert.strictEqual(missingAbort.status, 404)

            const scanStarted = scanExec.start('scan')
            assert.ok(scanStarted.ok)
            const abortRes = scanExec.abort(scanStarted.task.taskId)
            assert.ok(abortRes.ok)
            const scanDone = await scanStarted.done
            assert.strictEqual(scanDone.state, 'aborted')

            const staleAbort = scanExec.abort(scanStarted.task.taskId)
            assert.strictEqual(staleAbort.ok, false)
            if (!staleAbort.ok) assert.strictEqual(staleAbort.status, 409)

            // 2. Abort rebuild_albums via AbortSignal
            const albStub = createStubDeps()
            let albSignalAborted = false
            albStub.deps.album.createAlbumFromLibrary = async (opts?: any) => {
                await new Promise<void>((resolve) => {
                    opts?.signal?.addEventListener('abort', () => {
                        albSignalAborted = true
                        resolve()
                    }, { once: true })
                })
                return { skipped: false, aborted: true, count: 2, deleteAlbumsCount: 0, errors: [] }
            }
            const albExec = new LibraryTaskExecutor(albStub.deps)
            const albStarted = albExec.start('rebuild_albums')
            assert.ok(albStarted.ok)
            albExec.abort(albStarted.task.taskId)
            const albDone = await albStarted.done
            assert.strictEqual(albSignalAborted, true)
            assert.strictEqual(albDone.state, 'aborted')

            // 3. Abort rebuild_artists skips enqueueMissing
            const artStub = createStubDeps()
            artStub.deps.artistUtil.rebuildFromLibrary = async (opts?: any) => {
                await new Promise<void>((resolve) => {
                    opts?.signal?.addEventListener('abort', () => resolve(), { once: true })
                })
                return { total: 0, pruned: 0, aborted: true }
            }
            const artExec = new LibraryTaskExecutor(artStub.deps)
            const artStarted = artExec.start('rebuild_artists')
            assert.ok(artStarted.ok)
            artExec.abort(artStarted.task.taskId)
            const artDone = await artStarted.done
            assert.strictEqual(artDone.state, 'aborted')
            assert.strictEqual(artStub.getStats().enqueueCalls, 0)
        })

        await runTest('LibraryTaskExecutor: event emission order (task.status...task.log...task.done) and failed state', async () => {
            const { deps } = createStubDeps()
            const executor = new LibraryTaskExecutor(deps)
            const events: TaskSseEvent[] = []
            const unsub = executor.subscribe({
                onEvent: (ev) => events.push(ev),
                onClose: () => {},
            })

            const started = executor.start('sync')
            assert.ok(started.ok)
            const done = await started.done
            unsub()

            assert.strictEqual(events[0].event, 'task.status')
            assert.strictEqual(events[events.length - 1].event, 'task.done')
            const logEvents = events.filter(e => e.event === 'task.log')
            assert.ok(logEvents.length >= 1)
            for (const le of logEvents) {
                const payload = le.data as { entry: { kind: string; id: number } }
                assert.strictEqual(payload.entry.kind, 'sync')
                assert.ok(payload.entry.id > 0)
            }
            assert.strictEqual((events[events.length - 1].data as { task: { taskId: string; state: string } }).task.taskId, done.taskId)
            assert.strictEqual((events[events.length - 1].data as { task: { state: string } }).task.state, 'done')

            // Failure state
            const failStub = createStubDeps()
            failStub.deps.album.createAlbumFromLibrary = async () => {
                throw new Error('disk offline')
            }
            const failExec = new LibraryTaskExecutor(failStub.deps)
            const failStarted = failExec.start('rebuild_albums')
            assert.ok(failStarted.ok)
            const failDone = await failStarted.done
            assert.strictEqual(failDone.state, 'failed')
            assert.strictEqual(failDone.errors?.[0]?.error, 'disk offline')
        })

        await runTest('HTTP API: /api/library/tasks, SSE events & legacy /api/scan, /api/album_scan, /api/artists/scan', async () => {
            const origRunScan = library.runScan.bind(library)
            const origStopScan = library.stopScan.bind(library)
            const origCreateAlbum = album.createAlbumFromLibrary.bind(album)
            const origRebuildArtists = artistUtil.rebuildFromLibrary.bind(artistUtil)
            const origGetArtists = artistUtil.getArtists.bind(artistUtil)
            const origEnqueue = artistCoverFetcher.enqueueMissing.bind(artistCoverFetcher)

            const scanGate = makeDeferred<void>()
            ;(library as any).runScan = async () => {
                await scanGate.promise
                return makeScanStatus({ added: 2, processed: 2, queued: 2, discovered: 2 })
            }
            ;(library as any).stopScan = () => scanGate.resolve()
            ;(album as any).createAlbumFromLibrary = async (opts?: any) => {
                opts?.onProgress?.({ phase: 'rebuilding', done: 1, total: 1 })
                return { skipped: false, aborted: false, count: 1, deleteAlbumsCount: 0, errors: [] }
            }
            ;(artistUtil as any).rebuildFromLibrary = async () => ({ total: 7, pruned: 2 })
            ;(artistUtil as any).getArtists = async () => []
            ;(artistCoverFetcher as any).enqueueMissing = () => 3

            const app = new Koa()
            const router = new Router()
            router.use('/api', libraryTasksApiRoute.routes(), libraryTasksApiRoute.allowedMethods())
            router.use('/api', libraryApiRoute.routes(), libraryApiRoute.allowedMethods())
            router.use('/api', albumApiRoute.routes(), albumApiRoute.allowedMethods())
            router.use('/api', artistsApiRoute.routes(), artistsApiRoute.allowedMethods())
            app.use(bodyParser())
            app.use(router.routes())

            const server = await new Promise<http.Server>(resolve => {
                const s = app.listen(0, '127.0.0.1', () => resolve(s))
            })
            const addr = server.address() as { port: number }
            const base = `http://127.0.0.1:${addr.port}`

            try {
                // Invalid kind -> 400
                const badKindRes = await fetch(`${base}/api/library/tasks`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ kind: 'bogus' }),
                })
                assert.strictEqual(badKindRes.status, 400)

                // Start scan -> 202
                const startRes = await fetch(`${base}/api/library/tasks`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ kind: 'scan' }),
                })
                assert.strictEqual(startRes.status, 202)
                const startedJson = await startRes.json() as { task: { taskId: string; kind: string; state: string } }
                assert.strictEqual(startedJson.task.kind, 'scan')
                assert.strictEqual(startedJson.task.state, 'running')

                // Busy conflict -> 409
                const busyRes = await fetch(`${base}/api/library/tasks`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ kind: 'rebuild_albums' }),
                })
                assert.strictEqual(busyRes.status, 409)
                const busyJson = await busyRes.json() as { error: string; current: { taskId: string } }
                assert.strictEqual(busyJson.error, 'busy')
                assert.strictEqual(busyJson.current.taskId, startedJson.task.taskId)

                // Legacy /api/scan while busy returns 200 with legacy shape
                const legacyScanBusy = await fetch(`${base}/api/scan`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({}),
                })
                assert.strictEqual(legacyScanBusy.status, 200)
                const legacyScanBody = await legacyScanBusy.json() as any
                assert.strictEqual(legacyScanBody.isScan, true)
                assert.ok('status' in legacyScanBody)

                // Legacy /api/album_scan while busy -> 409
                const legacyAlbBusy = await fetch(`${base}/api/album_scan`, { method: 'POST' })
                assert.strictEqual(legacyAlbBusy.status, 409)

                // Legacy /api/artists/scan while busy -> 409
                const legacyArtBusy = await fetch(`${base}/api/artists/scan`, { method: 'POST' })
                assert.strictEqual(legacyArtBusy.status, 409)

                // GET current
                const curRes = await fetch(`${base}/api/library/tasks/current`)
                assert.strictEqual(curRes.status, 200)
                const curJson = await curRes.json() as { current: { taskId: string } | null; last: any }
                assert.strictEqual(curJson.current?.taskId, startedJson.task.taskId)

                // GET prune-preview while busy -> 409 {error:'busy', current}
                const previewBusyRes = await fetch(`${base}/api/library/prune-preview`)
                assert.strictEqual(previewBusyRes.status, 409)
                const previewBusyJson = await previewBusyRes.json() as { error: string; current: { taskId: string } }
                assert.strictEqual(previewBusyJson.error, 'busy')
                assert.strictEqual(previewBusyJson.current.taskId, startedJson.task.taskId)

                // SSE snapshot + abort + task.done
                const ac = new AbortController()
                const sseRes = await fetch(`${base}/api/library/tasks/events`, { signal: ac.signal })
                assert.strictEqual(sseRes.status, 200)
                const reader = sseRes.body!.getReader()
                const decoder = new TextDecoder()
                let buffer = ''
                const seen: Array<{ event: string; data: any }> = []
                let abortedSent = false
                try {
                    while (true) {
                        const { value, done } = await reader.read()
                        if (done) break
                        buffer += decoder.decode(value, { stream: true })
                        let sepIdx: number
                        while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
                            const block = buffer.slice(0, sepIdx)
                            buffer = buffer.slice(sepIdx + 2)
                            let event = 'message'
                            let dataRaw = ''
                            for (const line of block.split('\n')) {
                                if (line.startsWith('event:')) event = line.slice(6).trim()
                                else if (line.startsWith('data:')) dataRaw += line.slice(5).trim()
                            }
                            if (!dataRaw) continue
                            seen.push({ event, data: JSON.parse(dataRaw) })
                            if (event === 'snapshot' && !abortedSent) {
                                abortedSent = true
                                const abortRes = await fetch(`${base}/api/library/tasks/${startedJson.task.taskId}/abort`, {
                                    method: 'POST',
                                })
                                assert.strictEqual(abortRes.status, 200)
                            }
                            if (event === 'task.done') break
                        }
                        if (seen.some(e => e.event === 'task.done')) break
                    }
                } finally {
                    ac.abort()
                    reader.releaseLock()
                }
                assert.strictEqual(seen[0].event, 'snapshot')
                assert.strictEqual(seen[0].data.current.taskId, startedJson.task.taskId)
                const doneEv = seen.find(e => e.event === 'task.done')
                assert.ok(doneEv)
                assert.strictEqual(doneEv!.data.task.state, 'aborted')

                // GET prune-preview when idle -> 200
                const previewIdleRes = await fetch(`${base}/api/library/prune-preview`)
                assert.strictEqual(previewIdleRes.status, 200)
                const previewIdleJson = await previewIdleRes.json() as {
                    missing: number;
                    ignored: number;
                    corrupt: number;
                    total: number;
                    discovered: number;
                    samples: string[];
                }
                assert.strictEqual(typeof previewIdleJson.missing, 'number')
                assert.strictEqual(typeof previewIdleJson.ignored, 'number')
                assert.strictEqual(typeof previewIdleJson.corrupt, 'number')
                assert.strictEqual(typeof previewIdleJson.total, 'number')
                assert.strictEqual(typeof previewIdleJson.discovered, 'number')
                assert.ok(Array.isArray(previewIdleJson.samples))

                // Legacy /api/album_scan when idle -> 200 {status:'ok'}
                const legacyAlbOk = await fetch(`${base}/api/album_scan`, { method: 'POST' })
                assert.strictEqual(legacyAlbOk.status, 200)
                assert.deepStrictEqual(await legacyAlbOk.json(), { status: 'ok' })
                await libraryTasks.waitForCurrent()

                // Legacy /api/artists/scan blocks until done and returns {status,total,pruned,queuedCovers}
                const legacyArtOk = await fetch(`${base}/api/artists/scan`, { method: 'POST' })
                assert.strictEqual(legacyArtOk.status, 200)
                assert.deepStrictEqual(await legacyArtOk.json(), {
                    status: true,
                    total: 7,
                    pruned: 2,
                    queuedCovers: 3,
                })
            } finally {
                libraryTasks.closeSseClients()
                ;(library as any).runScan = origRunScan
                ;(library as any).stopScan = origStopScan
                ;(album as any).createAlbumFromLibrary = origCreateAlbum
                ;(artistUtil as any).rebuildFromLibrary = origRebuildArtists
                ;(artistUtil as any).getArtists = origGetArtists
                ;(artistCoverFetcher as any).enqueueMissing = origEnqueue
                await new Promise<void>(resolve => server.close(() => resolve()))
            }
        })

        await runTest('Album.createAlbumFromLibrary: fixes pagination-while-deleting bug and reports progress', async () => {
            const albumDbDir = path.join(tmpRoot, 'album_pagination_db')
            const testAlbumModel = new AlbumModel(albumDbDir)
            const testAlbumCtrl = new Album(testAlbumModel)

            // Seed 150 tracks: 120 missing on disk, 30 existing on disk (spanning > 1 page of LIMIT=100)
            const existingDir = path.join(musicDir, 'PaginationArtist', 'PaginationAlbum')
            await fs.mkdir(existingDir, { recursive: true })
            const tracks = []
            for (let i = 0; i < 150; i++) {
                const isExisting = i >= 120
                const filePath = isExisting
                    ? path.join(existingDir, `keep-${i}.mp3`)
                    : path.join(musicDir, 'Gone', `gone-${i}.mp3`)
                if (isExisting) {
                    await fs.writeFile(filePath, Buffer.alloc(32, 1))
                }
                tracks.push({
                    id: `pag-${i}`,
                    path: filePath,
                    title: `Track ${i}`,
                    artist: 'PaginationArtist',
                    album: 'PaginationAlbum',
                    genre: 'Pop',
                    size: 32,
                    extraInfo: {},
                })
            }
            await libraryModel.bulkInsert(tracks)

            const phases: string[] = []
            let lastTotal = 0
            const result = await testAlbumCtrl.createAlbumFromLibrary({
                onProgress: (p) => {
                    if (phases[phases.length - 1] !== p.phase) {
                        phases.push(p.phase)
                    }
                    if (p.total > 0) {
                        lastTotal = p.total
                    }
                },
            })

            assert.strictEqual(result.skipped, false)
            assert.strictEqual(result.aborted, false)
            assert.strictEqual(result.count, 150)
            assert.strictEqual(lastTotal, 150)
            assert.deepStrictEqual(phases, ['collecting', 'rebuilding', 'cleanup'])

            const remaining = await libraryModel.getMusicList(0, 500)
            assert.strictEqual(remaining.length, 30)
            assert.ok(remaining.every(t => Boolean(t.albumId)))

            // ArtistsUtil.rebuildFromLibrary honors pre-aborted AbortSignal without mutating persisted state
            const artistsDir = path.join(tmpRoot, 'artists_abort_test')
            const util = new ArtistsUtil({ artistsDir })
            util.insertArtist({ name: 'KeepMe' })
            await util.flush()
            const ac = new AbortController()
            ac.abort()
            const abortedRebuild = await util.rebuildFromLibrary({ signal: ac.signal })
            assert.strictEqual(abortedRebuild.aborted, true)
            assert.strictEqual((await util.getArtists()).length, 1)
        })

        await runTest('computePruneCandidates: classifies ignored/corrupt/missing and handles skippedReason', () => {
            const root = '/tmp/music-lib'
            const existingMap = new Map([
                [`${root}/keep.mp3`, { id: 'k1', albumId: 'a1' }],
                [`${root}/._hidden.mp3`, { id: 'h1', albumId: 'a1' }],
                [`${root}/@eaDir/meta.mp3`, { id: '', albumId: 'a1' }], // ignored takes precedence over corrupt
                [`${root}/ghost.mp3`, { id: '   ', albumId: 'a2' }],
                [`${root}/ghost-on-disk.mp3`, { id: '', albumId: 'a2' }], // discovered -> not corrupt
                [`${root}/missing1.mp3`, { id: 'm1', albumId: 'a3' }],
                [`${root}/missing2.mp3`, { id: 'm2', albumId: 'a3' }],
            ])
            const discovered = new Set([`${root}/keep.mp3`, `${root}/ghost-on-disk.mp3`])

            // 1. Normal pruneMissing=true
            const normal = computePruneCandidates(existingMap, discovered, {
                musicDir: root,
                rootReadable: true,
                dirErrorsCount: 0,
                pruneMissing: true,
            })
            assert.strictEqual(normal.skippedReason, undefined)
            assert.deepStrictEqual(normal.counts, { ignored: 2, corrupt: 1, missing: 2 })
            assert.strictEqual(normal.toRemove.size, 5)
            assert.strictEqual(normal.toRemove.get(`${root}/._hidden.mp3`)?.reason, 'ignored')
            assert.strictEqual(normal.toRemove.get(`${root}/@eaDir/meta.mp3`)?.reason, 'ignored')
            assert.strictEqual(normal.toRemove.get(`${root}/ghost.mp3`)?.reason, 'corrupt')
            assert.strictEqual(normal.toRemove.get(`${root}/missing1.mp3`)?.reason, 'missing')
            assert.strictEqual(normal.toRemove.get(`${root}/missing2.mp3`)?.reason, 'missing')

            // 2. dirErrorsCount > 0 skips missing and sets skippedReason
            const withDirErr = computePruneCandidates(existingMap, discovered, {
                musicDir: root,
                rootReadable: true,
                dirErrorsCount: 3,
                pruneMissing: true,
            })
            assert.strictEqual(
                withDirErr.skippedReason,
                '有 3 个目录读取失败，为避免误删已跳过清理失效曲目',
            )
            assert.deepStrictEqual(withDirErr.counts, { ignored: 2, corrupt: 1, missing: 0 })
            assert.strictEqual(withDirErr.toRemove.has(`${root}/missing1.mp3`), false)

            // 3. !rootReadable skips corrupt and missing and sets skippedReason
            const unreadable = computePruneCandidates(existingMap, discovered, {
                musicDir: root,
                rootReadable: false,
                dirErrorsCount: 1,
                pruneMissing: true,
            })
            assert.strictEqual(unreadable.skippedReason, '音乐目录不可读，已跳过清理')
            assert.deepStrictEqual(unreadable.counts, { ignored: 2, corrupt: 0, missing: 0 })
            assert.strictEqual(unreadable.toRemove.has(`${root}/ghost.mp3`), false)
            assert.strictEqual(unreadable.toRemove.has(`${root}/missing1.mp3`), false)

            // 4. pruneMissing=false does not populate skippedReason or missing
            const noPrune = computePruneCandidates(existingMap, discovered, {
                musicDir: root,
                rootReadable: false,
                dirErrorsCount: 2,
                pruneMissing: false,
            })
            assert.strictEqual(noPrune.skippedReason, undefined)
            assert.deepStrictEqual(noPrune.counts, { ignored: 2, corrupt: 0, missing: 0 })
        })

        await runTest('library.previewPrune: read-only, counts missing/ignored/corrupt, caps samples at 20', async () => {
            const previewRoot = path.join(tmpRoot, 'preview_music')
            const keepDir = path.join(previewRoot, 'KeepArtist', 'KeepAlbum')
            await fs.mkdir(keepDir, { recursive: true })
            const keepPath = path.join(keepDir, 'keep.mp3')
            await fs.writeFile(keepPath, Buffer.alloc(32, 7))

            // Start from a clean library DB state for accurate counts
            const beforeAll = await libraryModel.getAllPathMeta()
            await libraryModel.deleteByIds(Array.from(beforeAll.values()).map(v => v.id).filter(Boolean))
            await libraryModel.deleteByPaths(Array.from(beforeAll.keys()))

            const ignoredPath = path.join(previewRoot, 'KeepArtist', '._ignored.mp3')
            const corruptPath = path.join(previewRoot, 'Corrupt', 'empty-id.mp3')
            const missingTracks = Array.from({ length: 25 }, (_, i) => ({
                id: `prev-miss-${i}`,
                path: path.join(previewRoot, 'Missing', `gone-${i}.mp3`),
                title: `Gone ${i}`,
                artist: 'Missing',
                album: 'Gone',
                genre: 'Pop',
                size: 10,
                extraInfo: {},
            }))

            await libraryModel.bulkInsert([
                {
                    id: 'prev-keep',
                    path: keepPath,
                    title: 'Keep',
                    artist: 'KeepArtist',
                    album: 'KeepAlbum',
                    genre: 'Pop',
                    size: 32,
                    extraInfo: {},
                },
                {
                    id: 'prev-ignored',
                    path: ignoredPath,
                    title: 'Ignored',
                    artist: 'KeepArtist',
                    album: 'KeepAlbum',
                    genre: 'Pop',
                    size: 10,
                    extraInfo: {},
                },
                ...missingTracks,
            ])
            await (libraryModel as any).db.insertAsync({
                id: '',
                path: corruptPath,
                title: 'Corrupt',
                artist: 'Corrupt',
                album: 'Corrupt',
                genre: '',
                size: 10,
                extraInfo: {},
            })

            const countBefore = (await libraryModel.getAllPathMeta()).size
            assert.strictEqual(countBefore, 28)

            const preview = await library.previewPrune({ musicDir: previewRoot })
            assert.strictEqual(preview.discovered, 1)
            assert.strictEqual(preview.ignored, 1)
            assert.strictEqual(preview.corrupt, 1)
            assert.strictEqual(preview.missing, 25)
            assert.strictEqual(preview.total, 27)
            assert.strictEqual(preview.skippedReason, undefined)
            assert.strictEqual(preview.samples.length, 20)
            assert.ok(preview.samples.every(s => !s.startsWith(previewRoot)))

            // DB must remain completely untouched
            const countAfter = (await libraryModel.getAllPathMeta()).size
            assert.strictEqual(countAfter, countBefore)

            // Non-existent root dir returns skippedReason and keeps missing=0
            const unreadablePreview = await library.previewPrune({ musicDir: path.join(tmpRoot, 'no-such-music-dir') })
            assert.strictEqual(unreadablePreview.skippedReason, '音乐目录不可读，已跳过清理')
            assert.strictEqual(unreadablePreview.missing, 0)
            assert.strictEqual((await libraryModel.getAllPathMeta()).size, countBefore)
        })

        await runTest('skippedPruneReason: propagates to LibraryTask for sync (stub + unreadable subdir)', async () => {
            // 1. Stub propagation + clearing on subsequent task
            const reason = '有 1 个目录读取失败，为避免误删已跳过清理失效曲目'
            const { deps } = createStubDeps()
            let callIdx = 0
            deps.library.runScan = async () => {
                callIdx++
                return makeScanStatus({
                    isScanning: false,
                    phase: 'idle',
                    discovered: 1,
                    ...(callIdx === 1
                        ? {
                            errors: [{ path: '/music/locked', error: 'EACCES: permission denied' }],
                            skippedPruneReason: reason,
                        }
                        : {}),
                })
            }
            const executor = new LibraryTaskExecutor(deps)
            const syncStarted = executor.start('sync')
            assert.ok(syncStarted.ok)
            const syncDone = await syncStarted.done
            assert.strictEqual(syncDone.skippedPruneReason, reason)
            assert.strictEqual(executor.getLast()?.skippedPruneReason, reason)

            const scanStarted = executor.start('scan')
            assert.ok(scanStarted.ok)
            const scanDone = await scanStarted.done
            assert.strictEqual(scanDone.skippedPruneReason, undefined)

            // 2. Real unreadable subdir via chmod (when running non-root)
            const root = path.join(tmpRoot, 'unreadable_subdir_test')
            const lockedDir = path.join(root, 'locked')
            await fs.mkdir(lockedDir, { recursive: true })
            const existingBefore = await libraryModel.getAllPathMeta()
            await libraryModel.deleteByIds(Array.from(existingBefore.values()).map(v => v.id).filter(Boolean))
            await libraryModel.deleteByPaths(Array.from(existingBefore.keys()))
            const missingInRoot = path.join(root, 'missing-keep.mp3')
            await libraryModel.bulkInsert([
                {
                    id: 'keep-on-err',
                    path: missingInRoot,
                    title: 'Keep On Dir Err',
                    artist: 'A',
                    album: 'B',
                    genre: '',
                    size: 10,
                    extraInfo: {},
                },
            ])

            const isRoot = typeof process.getuid === 'function' && process.getuid() === 0
            if (!isRoot) {
                await fs.chmod(lockedDir, 0o000)
                try {
                    const realExec = new LibraryTaskExecutor()
                    const realSync = realExec.start('sync', { scanConfig: { musicDir: root, workerCount: 1 } })
                    assert.ok(realSync.ok)
                    const doneTask = await realSync.done
                    assert.strictEqual(
                        doneTask.skippedPruneReason,
                        '有 1 个目录读取失败，为避免误删已跳过清理失效曲目',
                    )
                    assert.ok((doneTask.errors?.length ?? 0) >= 1)
                    // Missing record must NOT have been pruned
                    assert.strictEqual((await libraryModel.getMusicBy({ path: missingInRoot })).length, 1)
                } finally {
                    await fs.chmod(lockedDir, 0o755)
                }
            }
        })
    } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true })
    }

    console.log('\nALL LIBRARY TASK TESTS PASSED')
}

main().catch(err => {
    console.error('LIBRARY TASK TEST FAILED:', err)
    process.exit(1)
})
