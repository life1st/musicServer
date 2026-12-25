import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import Koa from 'koa'
import Router from '@koa/router'
import bodyParser from 'koa-bodyparser'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { makeDeferred, makeScanStatus } from './libraryTasksHelpers'

describe('LibraryTasks HTTP API & SSE integration', () => {
    let tmpRoot: string
    let libraryTasks: typeof import('../../src/controller/libraryTasks').libraryTasks
    let libraryTasksApiRoute: typeof import('../../src/routers/apis/libraryTasksApi').libraryTasksApiRoute
    let libraryApiRoute: typeof import('../../src/routers/apis/libraryApi').libraryApiRoute
    let albumApiRoute: typeof import('../../src/routers/apis/albumApi').albumApiRoute
    let artistsApiRoute: typeof import('../../src/routers/apis/artistsApi').artistsApiRoute
    let library: typeof import('../../src/controller/library').library
    let album: typeof import('../../src/controller/album').album
    let artistUtil: typeof import('../../src/utils/artists').artistUtil
    let artistCoverFetcher: typeof import('../../src/utils/artistCoverProvider').artistCoverFetcher
    let libraryModel: typeof import('../../src/model/libraryModel').libraryModel

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-tasks-sse-'))
        const configDir = path.join(tmpRoot, 'config')
        const musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        ;({ libraryTasks } = await import('../../src/controller/libraryTasks'))
        ;({ libraryTasksApiRoute } = await import('../../src/routers/apis/libraryTasksApi'))
        ;({ libraryApiRoute } = await import('../../src/routers/apis/libraryApi'))
        ;({ albumApiRoute } = await import('../../src/routers/apis/albumApi'))
        ;({ artistsApiRoute } = await import('../../src/routers/apis/artistsApi'))
        ;({ library } = await import('../../src/controller/library'))
        ;({ album } = await import('../../src/controller/album'))
        ;({ artistUtil } = await import('../../src/utils/artists'))
        ;({ artistCoverFetcher } = await import('../../src/utils/artistCoverProvider'))
        ;({ libraryModel } = await import('../../src/model/libraryModel'))
    })

    afterAll(async () => {
        libraryModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('handles /api/library/tasks, SSE events, prune-preview, and legacy /api/scan, /api/album_scan, /api/artists/scan', async () => {
        const origRunScan = library.runScan.bind(library)
        const origStopScan = library.stopScan.bind(library)
        const origCreateAlbum = album.createAlbumFromLibrary.bind(album)
        const origRebuildArtists = artistUtil.rebuildFromLibrary.bind(artistUtil)
        const origGetArtists = artistUtil.getArtists.bind(artistUtil)
        const origEnqueue = artistCoverFetcher.enqueueMissing.bind(artistCoverFetcher)

        const scanGate = makeDeferred<void>()
        const libAny = library as unknown as Record<string, unknown>
        const albAny = album as unknown as Record<string, unknown>
        const artAny = artistUtil as unknown as Record<string, unknown>
        const fetcherAny = artistCoverFetcher as unknown as Record<string, unknown>

        libAny.runScan = async () => {
            await scanGate.promise
            return makeScanStatus({ added: 2, processed: 2, queued: 2, discovered: 2 })
        }
        libAny.stopScan = () => scanGate.resolve()
        albAny.createAlbumFromLibrary = async (opts?: { onProgress?: (p: { phase: string; done: number; total: number }) => void }) => {
            opts?.onProgress?.({ phase: 'rebuilding', done: 1, total: 1 })
            return { skipped: false, aborted: false, count: 1, deleteAlbumsCount: 0, errors: [] }
        }
        artAny.rebuildFromLibrary = async () => ({ total: 7, pruned: 2 })
        artAny.getArtists = async () => []
        fetcherAny.enqueueMissing = () => 3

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
            expect(badKindRes.status).toBe(400)

            // Start scan -> 202
            const startRes = await fetch(`${base}/api/library/tasks`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ kind: 'scan' }),
            })
            expect(startRes.status).toBe(202)
            const startedJson = await startRes.json() as { task: { taskId: string; kind: string; state: string } }
            expect(startedJson.task.kind).toBe('scan')
            expect(startedJson.task.state).toBe('running')

            // Busy conflict -> 409
            const busyRes = await fetch(`${base}/api/library/tasks`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ kind: 'rebuild_albums' }),
            })
            expect(busyRes.status).toBe(409)
            const busyJson = await busyRes.json() as { error: string; current: { taskId: string } }
            expect(busyJson.error).toBe('busy')
            expect(busyJson.current.taskId).toBe(startedJson.task.taskId)

            // Legacy /api/scan while busy returns 200 with legacy shape
            const legacyScanBusy = await fetch(`${base}/api/scan`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({}),
            })
            expect(legacyScanBusy.status).toBe(200)
            const legacyScanBody = await legacyScanBusy.json() as Record<string, unknown>
            expect(legacyScanBody.isScan).toBe(true)
            expect('status' in legacyScanBody).toBe(true)

            // Legacy /api/album_scan while busy -> 409
            const legacyAlbBusy = await fetch(`${base}/api/album_scan`, { method: 'POST' })
            expect(legacyAlbBusy.status).toBe(409)

            // Legacy /api/artists/scan while busy -> 409
            const legacyArtBusy = await fetch(`${base}/api/artists/scan`, { method: 'POST' })
            expect(legacyArtBusy.status).toBe(409)

            // GET current
            const curRes = await fetch(`${base}/api/library/tasks/current`)
            expect(curRes.status).toBe(200)
            const curJson = await curRes.json() as { current: { taskId: string } | null }
            expect(curJson.current?.taskId).toBe(startedJson.task.taskId)

            // GET prune-preview while busy -> 409 {error:'busy', current}
            const previewBusyRes = await fetch(`${base}/api/library/prune-preview`)
            expect(previewBusyRes.status).toBe(409)
            const previewBusyJson = await previewBusyRes.json() as { error: string; current: { taskId: string } }
            expect(previewBusyJson.error).toBe('busy')
            expect(previewBusyJson.current.taskId).toBe(startedJson.task.taskId)

            // SSE snapshot + abort + task.done
            const ac = new AbortController()
            const sseRes = await fetch(`${base}/api/library/tasks/events`, { signal: ac.signal })
            expect(sseRes.status).toBe(200)
            const reader = sseRes.body!.getReader()
            const decoder = new TextDecoder()
            let buffer = ''
            const seen: Array<{ event: string; data: Record<string, Record<string, unknown>> }> = []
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
                            expect(abortRes.status).toBe(200)
                        }
                        if (event === 'task.done') break
                    }
                    if (seen.some(e => e.event === 'task.done')) break
                }
            } finally {
                ac.abort()
                reader.releaseLock()
            }
            expect(seen[0].event).toBe('snapshot')
            expect(seen[0].data.current.taskId).toBe(startedJson.task.taskId)
            const doneEv = seen.find(e => e.event === 'task.done')
            expect(doneEv).toBeTruthy()
            expect(doneEv!.data.task.state).toBe('aborted')

            // GET prune-preview when idle -> 200
            const previewIdleRes = await fetch(`${base}/api/library/prune-preview`)
            expect(previewIdleRes.status).toBe(200)
            const previewIdleJson = await previewIdleRes.json() as {
                missing: number
                ignored: number
                corrupt: number
                total: number
                discovered: number
                samples: string[]
            }
            expect(typeof previewIdleJson.missing).toBe('number')
            expect(typeof previewIdleJson.ignored).toBe('number')
            expect(typeof previewIdleJson.corrupt).toBe('number')
            expect(typeof previewIdleJson.total).toBe('number')
            expect(typeof previewIdleJson.discovered).toBe('number')
            expect(Array.isArray(previewIdleJson.samples)).toBe(true)

            // Legacy /api/album_scan when idle -> 200 {status:'ok'}
            const legacyAlbOk = await fetch(`${base}/api/album_scan`, { method: 'POST' })
            expect(legacyAlbOk.status).toBe(200)
            expect(await legacyAlbOk.json()).toEqual({ status: 'ok' })
            await libraryTasks.waitForCurrent()

            // Legacy /api/artists/scan blocks until done and returns {status,total,pruned,queuedCovers}
            const legacyArtOk = await fetch(`${base}/api/artists/scan`, { method: 'POST' })
            expect(legacyArtOk.status).toBe(200)
            expect(await legacyArtOk.json()).toEqual({
                status: true,
                total: 7,
                pruned: 2,
                queuedCovers: 3,
            })
        } finally {
            libraryTasks.closeSseClients()
            libAny.runScan = origRunScan
            libAny.stopScan = origStopScan
            albAny.createAlbumFromLibrary = origCreateAlbum
            artAny.rebuildFromLibrary = origRebuildArtists
            artAny.getArtists = origGetArtists
            fetcherAny.enqueueMissing = origEnqueue
            await new Promise<void>(resolve => server.close(() => resolve()))
        }
    })
})
