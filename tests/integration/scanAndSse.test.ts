import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import ID3 from 'node-id3'
import Koa from 'koa'
import Router from '@koa/router'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { scanDirectoryTree } from '../../src/utils/scanner'

const coverCalls: string[] = []
vi.mock('../../src/utils/cover', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/cover')>()
    return {
        ...actual,
        genCoverInfo: async (params: Parameters<typeof actual.genCoverInfo>[0]) => {
            coverCalls.push(params.music.path)
            return actual.genCoverInfo(params)
        },
    }
})

const makeFlac = (title: string, artist: string, album: string) => {
    const encodeVorbisString = (str: string) => {
        const buf = Buffer.from(str, 'utf-8')
        const len = Buffer.alloc(4)
        len.writeUInt32LE(buf.length, 0)
        return Buffer.concat([len, buf])
    }
    const comments = [`TITLE=${title}`, `ARTIST=${artist}`, `ALBUM=${album}`]
    const commentCount = Buffer.alloc(4)
    commentCount.writeUInt32LE(comments.length, 0)
    const vorbisBody = Buffer.concat([
        encodeVorbisString('scanTest'),
        commentCount,
        ...comments.map(encodeVorbisString),
    ])
    const streamInfoHeader = Buffer.from([0x00, 0x00, 0x00, 0x22])
    const streamInfoBody = Buffer.alloc(34, 0)
    streamInfoBody[10] = 0x0a
    streamInfoBody[11] = 0xc4
    streamInfoBody[12] = 0x42
    streamInfoBody[13] = 0xf0
    const vorbisHeader = Buffer.alloc(4)
    vorbisHeader[0] = 0x84
    vorbisHeader[1] = (vorbisBody.length >>> 16) & 0xff
    vorbisHeader[2] = (vorbisBody.length >>> 8) & 0xff
    vorbisHeader[3] = vorbisBody.length & 0xff
    return Buffer.concat([Buffer.from('fLaC', 'ascii'), streamInfoHeader, streamInfoBody, vorbisHeader, vorbisBody])
}

describe('scanDirectoryTree, library.runScan, and onEvent integration', () => {
    let tmpRoot: string
    let libraryModel: typeof import('../../src/model/libraryModel').libraryModel
    let albumModel: typeof import('../../src/model/albumModel').albumModel
    let library: typeof import('../../src/controller/library').library
    let libraryApiRoute: typeof import('../../src/routers/apis/libraryApi').libraryApiRoute

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-scan-sse-'))
        const configDir = path.join(tmpRoot, 'config')
        const musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        ;({ libraryModel } = await import('../../src/model/libraryModel'))
        ;({ albumModel } = await import('../../src/model/albumModel'))
        ;({ library } = await import('../../src/controller/library'))
        ;({ libraryApiRoute } = await import('../../src/routers/apis/libraryApi'))
    })

    afterAll(async () => {
        libraryModel?.stopAutocompaction()
        albumModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('scanDirectoryTree ignores junk/dot files, keeps normal albums, detects covers, and breaks symlink loops', async () => {
        const treeRoot = path.join(tmpRoot, 'scan_tree_test')
        const albumDir = path.join(treeRoot, 'My Streams Album')
        const eaDir = path.join(treeRoot, '@eaDir')
        const rawDir = path.join(albumDir, 'raw')
        await fs.mkdir(albumDir, { recursive: true })
        await fs.mkdir(eaDir, { recursive: true })
        await fs.mkdir(rawDir, { recursive: true })
        await fs.writeFile(path.join(albumDir, 'keep.mp3'), Buffer.alloc(16, 1))
        await fs.writeFile(path.join(albumDir, '._fake.mp3'), Buffer.alloc(16, 2))
        await fs.writeFile(path.join(albumDir, '.DS_Store'), Buffer.alloc(8, 0))
        await fs.writeFile(path.join(albumDir, 'cover.jpg'), Buffer.from('best-cover'))
        await fs.writeFile(path.join(albumDir, 'folder.png'), Buffer.from('fallback-cover'))
        await fs.writeFile(path.join(eaDir, 'skip.mp3'), Buffer.alloc(16, 3))
        await fs.writeFile(path.join(rawDir, 'raw-skip.flac'), Buffer.alloc(16, 4))
        await fs.symlink(treeRoot, path.join(albumDir, 'loop'))

        const res = await scanDirectoryTree(treeRoot, { dirConcurrency: 4 })
        expect(res.rootReadable).toBe(true)
        expect(res.errors).toHaveLength(0)
        expect(res.musicFiles).toEqual([path.join(albumDir, 'keep.mp3')])
        expect(res.dirCovers.get(albumDir)).toBe(path.join(albumDir, 'cover.jpg'))
    })

    it('library.runScan handles initial scan, coverless no-reread, incremental skip, modify update, pruneMissing, and pruneOnly', async () => {
        const scanRoot = path.join(tmpRoot, 'e2e_scan_music')
        const albumADir = path.join(scanRoot, 'ArtistA', 'AlbumA')
        const albumBDir = path.join(scanRoot, 'ArtistB', 'AlbumB')
        await fs.mkdir(albumADir, { recursive: true })
        await fs.mkdir(albumBDir, { recursive: true })

        const mp3Path = path.join(albumADir, 'song1.mp3')
        const flacPath = path.join(albumBDir, 'song2.flac')
        const extCoverPath = path.join(albumADir, 'cover.jpg')
        const mp3Buf = ID3.write({ title: 'Scan One', artist: 'ArtistA', album: 'AlbumA' }, Buffer.alloc(1024, 0x33))
        await fs.writeFile(mp3Path, mp3Buf)
        await fs.writeFile(extCoverPath, Buffer.from('external-cover-jpeg-data'))
        await fs.writeFile(flacPath, makeFlac('Scan Two', 'ArtistB', 'AlbumB'))

        coverCalls.length = 0

        // 1. Initial scan (serial in-process)
        const s1 = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: true })
        expect(s1.isScanning).toBe(false)
        expect(s1.phase).toBe('idle')
        expect(s1.discovered).toBe(2)
        expect(s1.added).toBe(2)
        expect(s1.updated).toBe(0)
        expect(s1.skipped).toBe(0)
        expect(s1.failed).toBe(0)
        expect(s1.pruned).toBe(0)

        expect(coverCalls).toEqual([mp3Path])
        const [song1] = await libraryModel.getMusicBy({ path: mp3Path })
        const [song2] = await libraryModel.getMusicBy({ path: flacPath })
        expect(song1?.coverUrl).toBeTruthy()
        expect(typeof song1?.mtimeMs).toBe('number')
        expect(song2?.title).toBe('Scan Two')
        expect(song2?.coverUrl).toBeUndefined()

        // 2. Incremental rescan skips both unchanged tracks
        const s2 = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: true })
        expect(s2.discovered).toBe(2)
        expect(s2.added).toBe(0)
        expect(s2.updated).toBe(0)
        expect(s2.skipped).toBe(2)
        expect(s2.pruned).toBe(0)

        // 3. Modified track triggers update
        await fs.writeFile(flacPath, makeFlac('Scan Two Modified', 'ArtistB', 'AlbumB'))
        const future = new Date(Date.now() + 5000)
        await fs.utimes(flacPath, future, future)
        const s3 = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: true })
        expect(s3.updated).toBe(1)
        expect(s3.skipped).toBe(1)
        expect(s3.added).toBe(0)
        const [song2Updated] = await libraryModel.getMusicBy({ path: flacPath })
        expect(song2Updated?.title).toBe('Scan Two Modified')

        // 4. Auto-prune historical ignored records even when pruneMissing=false
        const hiddenPath = path.join(albumADir, '._hidden.mp3')
        const eaPath = path.join(scanRoot, '@eaDir', 'skip.mp3')
        const missingNormalPath = path.join(scanRoot, 'MissingNormal', 'gone.mp3')
        await libraryModel.bulkUpsert([
            { id: 'hidden-1', path: hiddenPath, title: '._hidden', artist: 'X', album: 'A', genre: '', size: 10, extraInfo: {} },
            { id: 'ea-1', path: eaPath, title: 'skip', artist: 'X', album: 'A', genre: '', size: 10, extraInfo: {} },
            { id: 'miss-1', path: missingNormalPath, title: 'Gone', artist: 'X', album: 'M', genre: '', size: 10, extraInfo: {} },
        ])
        const sIgnore = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: false })
        expect(sIgnore.pruned).toBe(2)
        expect(await libraryModel.getMusicBy({ path: hiddenPath })).toHaveLength(0)
        expect(await libraryModel.getMusicBy({ path: eaPath })).toHaveLength(0)
        expect(await libraryModel.getMusicBy({ path: missingNormalPath })).toHaveLength(1)
        await libraryModel.deleteMusic('miss-1', { saveToDel: false })

        // 5. Prune missing track and empty album
        const albumBId = song2Updated?.albumId
        expect(albumBId).toBeTruthy()
        await fs.unlink(flacPath)
        const s4 = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: true })
        expect(s4.pruned).toBe(1)
        expect(s4.skipped).toBe(1)
        expect(await libraryModel.getMusicBy({ path: flacPath })).toHaveLength(0)
        expect(await libraryModel.getDeletedMusic({ path: flacPath })).toBeNull()
        expect(await albumModel.getAlbum(albumBId!)).toBeNull()

        // 6. Fast pruneOnly mode
        const newUnparsedPath = path.join(albumADir, 'new-unparsed.mp3')
        await fs.writeFile(newUnparsedPath, ID3.write({ title: 'Should Not Parse', artist: 'ArtistA', album: 'AlbumA' }, Buffer.alloc(512, 0x11)))
        const rawDbPath = path.join(scanRoot, 'ArtistA', 'raw', 'old-raw.flac')
        const missingPruneOnlyPath = path.join(scanRoot, 'GoneDir', 'gone2.mp3')
        await libraryModel.bulkUpsert([
            { id: 'raw-1', path: rawDbPath, title: 'Raw Track', artist: 'ArtistA', album: 'A', genre: '', size: 10, extraInfo: {} },
            { id: 'miss-2', path: missingPruneOnlyPath, title: 'Gone 2', artist: 'ArtistA', album: 'A', genre: '', size: 10, extraInfo: {} },
        ])
        const sPruneOnly = await library.runScan({ musicDir: scanRoot, pruneOnly: true })
        expect(sPruneOnly.queued).toBe(0)
        expect(sPruneOnly.added).toBe(0)
        expect(sPruneOnly.updated).toBe(0)
        expect(sPruneOnly.pruned).toBe(2)
        expect(await libraryModel.getMusicBy({ path: rawDbPath })).toHaveLength(0)
        expect(await libraryModel.getMusicBy({ path: missingPruneOnlyPath })).toHaveLength(0)
        expect(await libraryModel.getMusicBy({ path: newUnparsedPath })).toHaveLength(0)
        await fs.unlink(newUnparsedPath)

        // 7. No-op removeMusicFromAlbum returns false, bulkRemoveMusicFromAlbums removes in one pass
        await albumModel.updateAlbum({
            albumInfo: { albumId: 'alb-bulk-rm', name: 'Bulk', artist: 'T', musicIds: ['x1', 'x2', 'x3'] },
        })
        expect(await albumModel.removeMusicFromAlbum('alb-bulk-rm', 'not-exist')).toBe(false)
        const bulkRemoved = await albumModel.bulkRemoveMusicFromAlbums(new Map([
            ['alb-bulk-rm', new Set(['x1', 'x3'])],
        ]))
        expect(bulkRemoved).toBe(1)
        expect((await albumModel.getAlbum('alb-bulk-rm'))?.musicIds).toEqual(['x2'])
    })

    it('emits status/log/done via onEvent with bounded concurrency and removes /api/scan/events', async () => {
        const events: Array<{ event: string; id?: number; data: Record<string, unknown> }> = []
        const scanDir = path.join(tmpRoot, 'on_event_scan_music')
        await fs.mkdir(scanDir, { recursive: true })
        await fs.writeFile(
            path.join(scanDir, 'ev-track-1.mp3'),
            ID3.write({ title: 'Event Track 1', artist: 'Event Artist', album: 'Event Album' }, Buffer.alloc(512, 0x44)),
        )
        await fs.writeFile(
            path.join(scanDir, 'ev-track-2.mp3'),
            ID3.write({ title: 'Event Track 2', artist: 'Event Artist', album: 'Event Album' }, Buffer.alloc(512, 0x55)),
        )

        const finalStatus = await library.runScan({
            musicDir: scanDir,
            workerCount: 2,
            onEvent: (ev) => {
                events.push({ event: ev.event, id: ev.id, data: ev.data as Record<string, unknown> })
            },
        })
        expect(finalStatus.workerCount).toBe(2)
        expect(finalStatus.added).toBe(2)
        expect(events.some(e => e.event === 'status')).toBe(true)
        const logEvents = events.filter(e => e.event === 'log')
        expect(logEvents.length).toBeGreaterThanOrEqual(2)
        expect(logEvents.every(e => typeof e.id === 'number' && e.id > 0)).toBe(true)
        expect(events[events.length - 1]?.event).toBe('done')
        expect(events[events.length - 1]?.data?.added).toBe(2)

        const app = new Koa()
        const router = new Router()
        router.use('/api', libraryApiRoute.routes(), libraryApiRoute.allowedMethods())
        app.use(router.routes())

        const server = await new Promise<http.Server>(resolve => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s))
        })
        try {
            const addr = server.address() as { port: number }
            const removedRes = await fetch(`http://127.0.0.1:${addr.port}/api/scan/events`)
            expect(removedRes.status).toBe(404)
            const statusRes = await fetch(`http://127.0.0.1:${addr.port}/api/scan/status`)
            expect(statusRes.status).toBe(200)
        } finally {
            await new Promise<void>(resolve => server.close(() => resolve()))
        }
    })
})
