import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { TaskSseEvent } from '../../src/types/libraryTask'
import { createStubDeps, makeDeferred, makeScanStatus } from './libraryTasksHelpers'

describe('LibraryTaskExecutor & prune core integration', () => {
    let tmpRoot: string
    let configDir: string
    let musicDir: string
    let LibraryTaskExecutor: typeof import('../../src/controller/libraryTasks').LibraryTaskExecutor
    let libraryModel: typeof import('../../src/model/libraryModel').libraryModel
    let AlbumModel: typeof import('../../src/model/albumModel').AlbumModel
    let Album: typeof import('../../src/controller/album').Album
    let ArtistsUtil: typeof import('../../src/utils/artists').ArtistsUtil
    let library: typeof import('../../src/controller/library').library

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-tasks-core-'))
        configDir = path.join(tmpRoot, 'config')
        musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        ;({ LibraryTaskExecutor } = await import('../../src/controller/libraryTasks'))
        ;({ libraryModel } = await import('../../src/model/libraryModel'))
        ;({ AlbumModel } = await import('../../src/model/albumModel'))
        ;({ Album } = await import('../../src/controller/album'))
        ;({ ArtistsUtil } = await import('../../src/utils/artists'))
        ;({ library } = await import('../../src/controller/library'))
    })

    afterAll(async () => {
        libraryModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('routes scan, sync, prune, rebuild_albums, and rebuild_artists kinds', async () => {
        const { deps, getStats } = createStubDeps()
        const executor = new LibraryTaskExecutor(deps as never)

        const s = executor.start('scan')
        expect(s.ok).toBe(true)
        if (!s.ok) return
        const sDone = await s.done
        expect(sDone.state).toBe('done')
        expect(sDone.kind).toBe('scan')
        expect(sDone.trigger).toBe('user')
        expect(sDone.summary?.added).toBe(1)
        expect(sDone.summary?.pruned).toBe(0)

        const sync = executor.start('sync')
        expect(sync.ok).toBe(true)
        if (!sync.ok) return
        const syncDone = await sync.done
        expect(syncDone.summary?.pruned).toBe(2)

        const prune = executor.start('prune')
        expect(prune.ok).toBe(true)
        if (!prune.ok) return
        await prune.done

        const configs = getStats().recordedScanConfigs
        expect(configs).toHaveLength(3)
        expect(configs[0].pruneMissing).toBe(false)
        expect(configs[0].pruneOnly).toBe(false)
        expect(configs[1].pruneMissing).toBe(true)
        expect(configs[1].pruneOnly).toBe(false)
        expect(configs[2].pruneOnly).toBe(true)
        expect(configs[2].pruneMissing).toBe(true)
        expect(configs[2].checkModified).toBe(false)

        const alb = executor.start('rebuild_albums')
        expect(alb.ok).toBe(true)
        if (!alb.ok) return
        const albDone = await alb.done
        expect(albDone.state).toBe('done')
        expect(albDone.summary?.count).toBe(5)
        expect(albDone.summary?.deletedAlbums).toBe(1)

        const art = executor.start('rebuild_artists')
        expect(art.ok).toBe(true)
        if (!art.ok) return
        const artDone = await art.done
        expect(artDone.state).toBe('done')
        expect(artDone.summary?.total).toBe(4)
        expect(artDone.summary?.pruned).toBe(1)
        expect(artDone.summary?.queuedCovers).toBe(2)
        expect(getStats().enqueueCalls).toBe(1)
        expect(getStats().scanSubscriberCount).toBe(0)
    })

    it('rejects concurrent user task and skips schedule task when busy', async () => {
        const gate = makeDeferred<void>()
        const { deps, getStats } = createStubDeps()
        deps.album.createAlbumFromLibrary = async () => {
            await gate.promise
            return { skipped: false, aborted: false, count: 1, deleteAlbumsCount: 0, errors: [] }
        }
        const executor = new LibraryTaskExecutor(deps as never)

        const first = executor.start('rebuild_albums', { trigger: 'user' })
        expect(first.ok).toBe(true)
        if (!first.ok) return

        const second = executor.start('scan', { trigger: 'user' })
        expect(second.ok).toBe(false)
        if (second.ok === false) {
            expect(second.error).toBe('busy')
            expect(second.current.taskId).toBe(first.task.taskId)
            expect(second.current.kind).toBe('rebuild_albums')
            expect(second.skipped).toBeFalsy()
        }

        const scheduled = executor.start('scan', { trigger: 'schedule' })
        expect(scheduled.ok).toBe(false)
        if (scheduled.ok === false) {
            expect(scheduled.error).toBe('busy')
            expect(scheduled.skipped).toBe(true)
            expect(scheduled.current.taskId).toBe(first.task.taskId)
        }

        gate.resolve()
        await first.done
        expect(getStats().recordedScanConfigs).toHaveLength(0)

        const scheduledIdle = executor.start('scan', { trigger: 'schedule' })
        expect(scheduledIdle.ok).toBe(true)
        if (!scheduledIdle.ok) return
        const done = await scheduledIdle.done
        expect(done.trigger).toBe('schedule')
        expect(done.state).toBe('done')
    })

    it('aborts scan and rebuild tasks and sets state=aborted', async () => {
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
        const scanExec = new LibraryTaskExecutor(scanStub.deps as never)
        const missingAbort = scanExec.abort('no-such-id')
        expect(missingAbort.ok).toBe(false)
        if (missingAbort.ok === false) expect(missingAbort.status).toBe(404)

        const scanStarted = scanExec.start('scan')
        expect(scanStarted.ok).toBe(true)
        if (!scanStarted.ok) return
        const abortRes = scanExec.abort(scanStarted.task.taskId)
        expect(abortRes.ok).toBe(true)
        const scanDone = await scanStarted.done
        expect(scanDone.state).toBe('aborted')

        const staleAbort = scanExec.abort(scanStarted.task.taskId)
        expect(staleAbort.ok).toBe(false)
        if (staleAbort.ok === false) expect(staleAbort.status).toBe(409)

        // 2. Abort rebuild_albums via AbortSignal
        const albStub = createStubDeps()
        let albSignalAborted = false
        albStub.deps.album.createAlbumFromLibrary = async (opts?: { signal?: AbortSignal }) => {
            await new Promise<void>((resolve) => {
                opts?.signal?.addEventListener('abort', () => {
                    albSignalAborted = true
                    resolve()
                }, { once: true })
            })
            return { skipped: false, aborted: true, count: 2, deleteAlbumsCount: 0, errors: [] }
        }
        const albExec = new LibraryTaskExecutor(albStub.deps as never)
        const albStarted = albExec.start('rebuild_albums')
        expect(albStarted.ok).toBe(true)
        if (!albStarted.ok) return
        albExec.abort(albStarted.task.taskId)
        const albDone = await albStarted.done
        expect(albSignalAborted).toBe(true)
        expect(albDone.state).toBe('aborted')

        // 3. Abort rebuild_artists skips enqueueMissing
        const artStub = createStubDeps()
        artStub.deps.artistUtil.rebuildFromLibrary = async (opts?: { signal?: AbortSignal }) => {
            await new Promise<void>((resolve) => {
                opts?.signal?.addEventListener('abort', () => resolve(), { once: true })
            })
            return { total: 0, pruned: 0, aborted: true }
        }
        const artExec = new LibraryTaskExecutor(artStub.deps as never)
        const artStarted = artExec.start('rebuild_artists')
        expect(artStarted.ok).toBe(true)
        if (!artStarted.ok) return
        artExec.abort(artStarted.task.taskId)
        const artDone = await artStarted.done
        expect(artDone.state).toBe('aborted')
        expect(artStub.getStats().enqueueCalls).toBe(0)
    })

    it('emits events in order (task.status...task.log...task.done) and handles failure state', async () => {
        const { deps } = createStubDeps()
        const executor = new LibraryTaskExecutor(deps as never)
        const events: TaskSseEvent[] = []
        const unsub = executor.subscribe({
            onEvent: (ev) => events.push(ev),
            onClose: () => {},
        })

        const started = executor.start('sync')
        expect(started.ok).toBe(true)
        if (!started.ok) return
        const done = await started.done
        unsub()

        expect(events[0].event).toBe('task.status')
        expect(events[events.length - 1].event).toBe('task.done')
        const logEvents = events.filter(e => e.event === 'task.log')
        expect(logEvents.length).toBeGreaterThanOrEqual(1)
        for (const le of logEvents) {
            const payload = le.data as { entry: { kind: string; id: number } }
            expect(payload.entry.kind).toBe('sync')
            expect(payload.entry.id).toBeGreaterThan(0)
        }
        expect((events[events.length - 1].data as { task: { taskId: string } }).task.taskId).toBe(done.taskId)
        expect((events[events.length - 1].data as { task: { state: string } }).task.state).toBe('done')

        const failStub = createStubDeps()
        failStub.deps.album.createAlbumFromLibrary = async () => {
            throw new Error('disk offline')
        }
        const failExec = new LibraryTaskExecutor(failStub.deps as never)
        const failStarted = failExec.start('rebuild_albums')
        expect(failStarted.ok).toBe(true)
        if (!failStarted.ok) return
        const failDone = await failStarted.done
        expect(failDone.state).toBe('failed')
        expect(failDone.errors?.[0]?.error).toBe('disk offline')
    })

    it('Album.createAlbumFromLibrary fixes pagination-while-deleting and ArtistsUtil honors abort signal', async () => {
        const albumDbDir = path.join(tmpRoot, 'album_pagination_db')
        const testAlbumModel = new AlbumModel(albumDbDir)
        const testAlbumCtrl = new Album(testAlbumModel)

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
                if (phases[phases.length - 1] !== p.phase) phases.push(p.phase)
                if (p.total > 0) lastTotal = p.total
            },
        })

        expect(result.skipped).toBe(false)
        expect(result.aborted).toBe(false)
        expect(result.count).toBe(150)
        expect(lastTotal).toBe(150)
        expect(phases).toEqual(['collecting', 'rebuilding', 'cleanup'])

        const remaining = await libraryModel.getMusicList(0, 500)
        expect(remaining).toHaveLength(30)
        expect(remaining.every(t => Boolean(t.albumId))).toBe(true)

        testAlbumModel.stopAutocompaction()

        const artistsDir = path.join(tmpRoot, 'artists_abort_test')
        const util = new ArtistsUtil({ artistsDir })
        util.insertArtist({ name: 'KeepMe' })
        await util.flush()
        const ac = new AbortController()
        ac.abort()
        const abortedRebuild = await util.rebuildFromLibrary({ signal: ac.signal })
        expect(abortedRebuild.aborted).toBe(true)
        expect(await util.getArtists()).toHaveLength(1)
    })

    it('library.previewPrune is read-only, counts missing/ignored/corrupt, and caps samples at 20', async () => {
        const previewRoot = path.join(tmpRoot, 'preview_music')
        const keepDir = path.join(previewRoot, 'KeepArtist', 'KeepAlbum')
        await fs.mkdir(keepDir, { recursive: true })
        const keepPath = path.join(keepDir, 'keep.mp3')
        await fs.writeFile(keepPath, Buffer.alloc(32, 7))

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
        await (libraryModel as unknown as { db: { insertAsync: (doc: Record<string, unknown>) => Promise<unknown> } }).db.insertAsync({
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
        expect(countBefore).toBe(28)

        const preview = await library.previewPrune({ musicDir: previewRoot })
        expect(preview.discovered).toBe(1)
        expect(preview.ignored).toBe(1)
        expect(preview.corrupt).toBe(1)
        expect(preview.missing).toBe(25)
        expect(preview.total).toBe(27)
        expect(preview.skippedReason).toBeUndefined()
        expect(preview.samples).toHaveLength(20)
        expect(preview.samples.every(s => !s.startsWith(previewRoot))).toBe(true)

        expect((await libraryModel.getAllPathMeta()).size).toBe(countBefore)

        const unreadablePreview = await library.previewPrune({ musicDir: path.join(tmpRoot, 'no-such-music-dir') })
        expect(unreadablePreview.skippedReason).toBe('音乐目录不可读，已跳过清理')
        expect(unreadablePreview.missing).toBe(0)
        expect((await libraryModel.getAllPathMeta()).size).toBe(countBefore)
    })

    it('propagates skippedPruneReason to LibraryTask for sync (stub + unreadable subdir)', async () => {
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
        const executor = new LibraryTaskExecutor(deps as never)
        const syncStarted = executor.start('sync')
        expect(syncStarted.ok).toBe(true)
        if (!syncStarted.ok) return
        const syncDone = await syncStarted.done
        expect(syncDone.skippedPruneReason).toBe(reason)
        expect(executor.getLast()?.skippedPruneReason).toBe(reason)

        const scanStarted = executor.start('scan')
        expect(scanStarted.ok).toBe(true)
        if (!scanStarted.ok) return
        const scanDone = await scanStarted.done
        expect(scanDone.skippedPruneReason).toBeUndefined()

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
                expect(realSync.ok).toBe(true)
                if (!realSync.ok) return
                const doneTask = await realSync.done
                expect(doneTask.skippedPruneReason).toBe('有 1 个目录读取失败，为避免误删已跳过清理失效曲目')
                expect(doneTask.errors?.length ?? 0).toBeGreaterThanOrEqual(1)
                expect(await libraryModel.getMusicBy({ path: missingInRoot })).toHaveLength(1)
            } finally {
                await fs.chmod(lockedDir, 0o755)
            }
        }
    })
})
