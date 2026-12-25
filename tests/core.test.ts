import assert from 'assert'
import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import { Readable } from 'stream'
import ID3 from 'node-id3'
import Koa from 'koa'
import Router from '@koa/router'
import {
    escapeRegExp,
    isPathInsideDir,
    parsePagination,
    sanitizeSearchQuery,
} from '../src/utils/security'
import { isMusicFile } from '../src/utils/file'
import { uploader } from '../src/utils/uploadUtil'
import { getImgThemeColors } from '../src/static/utils/color'
import { AudioWave } from '../src/static/Components/AudioWave/AudioWave'

const runTest = async (name: string, fn: () => void | Promise<void>) => {
    await fn()
    console.log(`PASS: ${name}`)
}

const buildMultipartRequest = (
    filename: string,
    content: Buffer,
    contentType = 'image/jpeg',
    overrideContentLength?: number,
): http.IncomingMessage => {
    const boundary = '----musicserver-test-boundary'
    const head = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
        `Content-Type: ${contentType}\r\n\r\n`,
        'utf-8',
    )
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf-8')
    const payload = Buffer.concat([head, content, tail])

    const stream = Readable.from([payload]) as unknown as http.IncomingMessage
    stream.headers = {
        'content-type': `multipart/form-data; boundary=${boundary}`,
        'content-length': String(overrideContentLength ?? payload.length),
    }
    return stream
}

const main = async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-core-test-'))
    const configDir = path.join(tmpRoot, 'config')
    const musicDir = path.join(tmpRoot, 'music')
    await fs.mkdir(musicDir, { recursive: true })

    process.env.NODE_ENV = 'test'
    process.env.MUSIC_SERVER_CONFIG_DIR = configDir
    process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

    const { ArtistsUtil } = require('../src/utils/artists') as typeof import('../src/utils/artists')
    const { AlbumModel } = require('../src/model/albumModel') as typeof import('../src/model/albumModel')
    const { Album } = require('../src/controller/album') as typeof import('../src/controller/album')
    const { libraryModel } = require('../src/model/libraryModel') as typeof import('../src/model/libraryModel')
    const { library } = require('../src/controller/library') as typeof import('../src/controller/library')
    const { playlistModel } = require('../src/model/playlistModel') as typeof import('../src/model/playlistModel')
    const { musicFileHandler } = require('../src/routers/file') as typeof import('../src/routers/file')
    const { extractEmbeddedLyric } = require('../src/utils/lyrics/localSource') as typeof import('../src/utils/lyrics/localSource')

    try {
        await runTest('security utils: escapeRegExp, sanitizeSearchQuery, isPathInsideDir, parsePagination', () => {
            assert.strictEqual(escapeRegExp('a+b*(c)?[d]'), 'a\\+b\\*\\(c\\)\\?\\[d\\]')
            assert.strictEqual(sanitizeSearchQuery('  hello world  ', 5), 'hello')
            assert.strictEqual(sanitizeSearchQuery(null), '')
            assert.strictEqual(isPathInsideDir('/tmp/base', '/tmp/base/file.jpg'), true)
            assert.strictEqual(isPathInsideDir('/tmp/base', '/tmp/base2/file.jpg'), false)
            assert.strictEqual(isPathInsideDir('/tmp/base', '/tmp/base/../secret'), false)
            assert.deepStrictEqual(parsePagination('abc', '-5', 30, 100), { page: 0, limit: 30 })
            assert.deepStrictEqual(parsePagination('2', '500', 30, 100), { page: 2, limit: 100 })
            assert.deepStrictEqual(parsePagination('-3', '15', 30, 100), { page: 0, limit: 15 })
        })

        await runTest('isMusicFile: multi-format and false-positive rejection', () => {
            assert.strictEqual(isMusicFile('/a/b/song.mp3'), true)
            assert.strictEqual(isMusicFile('/a/b/song.FLAC'), true)
            assert.strictEqual(isMusicFile('/a/b/song.m4a'), true)
            assert.strictEqual(isMusicFile('/a/b/song.ogg'), true)
            assert.strictEqual(isMusicFile('/a/b/song.opus'), true)
            assert.strictEqual(isMusicFile('/a/b/song.wav'), true)
            assert.strictEqual(isMusicFile('/a/b/song.mp3.bak'), false)
            assert.strictEqual(isMusicFile('/a/b/cover.jpg'), false)
        })

        await runTest('uploadUtil: auto-creates dir, sanitizes traversal name, rejects bad ext & oversize', async () => {
            const uploadDir = path.join(tmpRoot, 'uploads_auto')
            const imgData = Buffer.from('fake-jpeg-bytes')

            const badExtReq = buildMultipartRequest('evil.sh', Buffer.from('echo hi'), 'text/plain')
            const badExtRes = await uploader({ uploadFolder: uploadDir, req: badExtReq })
            assert.strictEqual(badExtRes.success, false)
            assert.strictEqual(badExtRes.statusCode, 400)

            const bigReq = buildMultipartRequest('big.jpg', Buffer.alloc(128, 1))
            const bigRes = await uploader({ uploadFolder: uploadDir, req: bigReq, limitSize: 64 })
            assert.strictEqual(bigRes.success, false)
            assert.strictEqual(bigRes.statusCode, 413)

            const traversalReq = buildMultipartRequest('../../pwned.jpg', imgData)
            const okRes = await uploader({ uploadFolder: uploadDir, req: traversalReq })
            assert.strictEqual(okRes.success, true)
            assert.ok(okRes.filename && /^[0-9a-f-]+\.jpg$/.test(okRes.filename))
            assert.strictEqual(isPathInsideDir(uploadDir, path.join(uploadDir, okRes.filename)), true)
            const outsideCheck = await fs.stat(path.join(tmpRoot, 'pwned.jpg')).catch(() => null)
            assert.strictEqual(outsideCheck, null)
        })

        await runTest('ArtistsUtil: migrates legacy artists.txt, blocks traversal, replaces & deletes old cover', async () => {
            const artistsDir = path.join(tmpRoot, 'artists_test')
            const tmpUploadDir = path.join(tmpRoot, 'artists_upload')
            await fs.mkdir(artistsDir, { recursive: true })
            await fs.mkdir(tmpUploadDir, { recursive: true })

            const legacyContent = `${encodeURIComponent('周杰伦')} zhoujielun undefined\n${encodeURIComponent('林俊杰')} linjunjie old.jpg\n`
            await fs.writeFile(path.join(artistsDir, 'artists.txt'), legacyContent, 'utf-8')
            await fs.writeFile(path.join(artistsDir, 'old.jpg'), 'old-cover')

            const util = new ArtistsUtil({ artistsDir, uploadTmpDir: tmpUploadDir })
            const loaded = await util.getArtists()
            assert.strictEqual(loaded.length, 2)
            assert.strictEqual(loaded[0].cover, undefined)
            assert.strictEqual(loaded[1].cover, 'old.jpg')

            const traversalBlocked = await util.updateArtist({ name: '周杰伦', covername: '../artists.json' })
            assert.strictEqual(traversalBlocked, false)

            await fs.writeFile(path.join(tmpUploadDir, 'new.png'), 'new-cover')
            const updated = await util.updateArtist({ name: '林俊杰', covername: 'new.png' })
            assert.strictEqual(updated, true)
            const oldExists = await fs.stat(path.join(artistsDir, 'old.jpg')).catch(() => null)
            assert.strictEqual(oldExists, null)
            const stream = await util.getCover('林俊杰')
            assert.strictEqual(stream, null)
            const after = await util.getArtists()
            assert.ok(after[1].cover && after[1].cover.endsWith('.png'))
            const coverStream = await util.getCover(after[1].cover)
            assert.ok(coverStream)
            coverStream.destroy()
        })

        await runTest('AlbumModel & Album: protects cover, serializes concurrent writes, $or search, deletes empty', async () => {
            const testAlbumDbDir = path.join(tmpRoot, 'album_db_test')
            const model = new AlbumModel(testAlbumDbDir)
            const ctrl = new Album(model)

            await model.updateAlbum({
                albumInfo: {
                    albumId: 'alb-1',
                    name: 'Jay Album',
                    artist: 'Jay Chou',
                    coverId: 'cov-1',
                    coverUrl: '/tmp/cov-1.jpg',
                    musicIds: ['m1'],
                },
                musicId: 'm1',
            })

            // Incoming track with empty cover and unknown album name must NOT wipe existing metadata
            await model.updateAlbum({
                albumInfo: {
                    albumId: 'alb-1',
                    name: '未知专辑-Jay',
                    artist: 'Jay Chou',
                    coverId: '',
                    coverUrl: '',
                    musicIds: ['m2'],
                },
                musicId: 'm2',
            })

            const afterMerge = await model.getAlbum('alb-1')
            assert.strictEqual(afterMerge?.coverId, 'cov-1')
            assert.strictEqual(afterMerge?.coverUrl, '/tmp/cov-1.jpg')
            assert.strictEqual(afterMerge?.name, 'Jay Album')
            assert.deepStrictEqual(afterMerge?.musicIds.sort(), ['m1', 'm2'])

            // Concurrent writes must not drop track IDs
            const concurrentIds = Array.from({ length: 15 }, (_, idx) => `c-${idx}`)
            await Promise.all(concurrentIds.map(id => model.updateAlbum({
                albumInfo: { albumId: 'alb-conc', name: 'Concurrent', artist: 'Tester', musicIds: [id] },
                musicId: id,
            })))
            const concAlbum = await model.getAlbum('alb-conc')
            assert.strictEqual(concAlbum?.musicIds.length, 15)

            // $or search with special regex chars must not throw
            const byName = await ctrl.searchAlbums('Jay', 0, 10)
            assert.strictEqual(byName.length, 1)
            const bySpecial = await ctrl.searchAlbums('[a+b*(c)', 0, 10)
            assert.deepStrictEqual(bySpecial, [])

            // Delete empty albums in one pass (no pagination skip bug)
            for (let i = 0; i < 40; i++) {
                await model.updateAlbum({
                    albumInfo: { albumId: `empty-${i}`, name: `Empty ${i}`, artist: 'None', musicIds: [] },
                })
            }
            const removedCount = await model.deleteEmptyAlbums()
            assert.strictEqual(removedCount, 40)
            const remaining = await model.getAlbumListBy({}, { pageNum: 0, limit: 100 })
            assert.strictEqual(remaining.length, 2)
        })

        await runTest('library & playlist: safe deleteMusic cascade, ReDoS-safe search, replaceMusicId', async () => {
            const songPath = path.join(musicDir, 'cascade-song.mp3')
            await fs.writeFile(songPath, Buffer.alloc(64, 0))
            await libraryModel.updateMusic({
                id: 'song-1',
                path: songPath,
                title: 'Hello World',
                artist: 'Tester',
                album: 'Demo',
                genre: 'Pop',
                albumId: 'alb-del',
                size: 64,
                extraInfo: {},
            })

            const { albumModel } = require('../src/model/albumModel') as typeof import('../src/model/albumModel')
            await albumModel.updateAlbum({
                albumInfo: { albumId: 'alb-del', name: 'Demo', artist: 'Tester', musicIds: ['song-1'] },
                musicId: 'song-1',
            })
            const pl = await playlistModel.createPlaylist({ title: 'Favorites' })
            await playlistModel.updatePlaylist(pl.id, { id: 'song-1' })

            // ReDoS / invalid regex input must not throw
            const regRes = await library.searchMusic('[*(a+)+$', { pageNum: 0, limit: 10 })
            assert.deepStrictEqual(regRes, [])

            // Multi-word keyword search works
            const wordRes = await library.searchMusic('world demo hello', { pageNum: 0, limit: 10 })
            assert.strictEqual(wordRes.length, 1)

            // Replace ID propagates to album & playlist
            await albumModel.replaceMusicId('song-1', 'song-1-new', 'alb-del')
            await playlistModel.replaceMusicId('song-1', 'song-1-new')
            assert.deepStrictEqual((await albumModel.getAlbum('alb-del'))?.musicIds, ['song-1-new'])
            assert.deepStrictEqual((await playlistModel.getPlaylist(pl.id))?.musicIds, ['song-1-new'])

            // Deleting missing ID does not throw or insert null into deletedMusicdb
            const missingState = await library.deleteMusic('does-not-exist')
            assert.strictEqual(missingState, 2)

            // Cascade delete removes from album and playlist
            await libraryModel.updateMusic({
                id: 'song-1-new',
                path: songPath,
                title: 'Hello World',
                artist: 'Tester',
                album: 'Demo',
                genre: 'Pop',
                albumId: 'alb-del',
                size: 64,
                extraInfo: {},
            })
            const delState = await library.deleteMusic('song-1-new')
            assert.strictEqual(delState, 0)
            assert.deepStrictEqual((await albumModel.getAlbum('alb-del'))?.musicIds, [])
            assert.deepStrictEqual((await playlistModel.getPlaylist(pl.id))?.musicIds, [])
        })

        await runTest('file router: async HTTP Range GET/HEAD + ETag + 416', async () => {
            const audioPath = path.join(musicDir, 'range-test.mp3')
            const content = Buffer.from('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ')
            await fs.writeFile(audioPath, content)
            await libraryModel.updateMusic({
                id: 'range-1',
                path: audioPath,
                title: 'Range Song',
                artist: 'Tester',
                album: 'Test',
                genre: 'Pop',
                size: content.length,
                extraInfo: {},
            })

            const app = new Koa()
            const router = new Router()
            router.get('/file/music/:id', musicFileHandler)
            router.head('/file/music/:id', musicFileHandler)
            app.use(router.routes())

            const server = await new Promise<http.Server>(resolve => {
                const s = app.listen(0, '127.0.0.1', () => resolve(s))
            })
            try {
                const addr = server.address() as { port: number }
                const baseUrl = `http://127.0.0.1:${addr.port}/file/music/range-1`

                const headRes = await fetch(baseUrl, { method: 'HEAD' })
                assert.strictEqual(headRes.status, 200)
                assert.ok(headRes.headers.get('etag'))
                assert.strictEqual(headRes.headers.get('content-length'), String(content.length))

                const rangeRes = await fetch(baseUrl, { headers: { Range: 'bytes=10-15' } })
                assert.strictEqual(rangeRes.status, 206)
                assert.strictEqual(rangeRes.headers.get('content-range'), `bytes 10-15/${content.length}`)
                assert.strictEqual(await rangeRes.text(), 'ABCDEF')

                const badRangeRes = await fetch(baseUrl, { headers: { Range: 'bytes=999-1000' } })
                assert.strictEqual(badRangeRes.status, 416)
            } finally {
                await new Promise<void>(resolve => server.close(() => resolve()))
            }
        })

        await runTest('extractEmbeddedLyric: reads ID3v2 header slice without full file load', async () => {
            const bigPath = path.join(musicDir, 'big-uslt.mp3')
            const tagBuf = ID3.write(
                {
                    title: 'Header Test',
                    unsynchronisedLyrics: { language: 'eng', text: '[00:01.00]Slice works' },
                },
                Buffer.alloc(16, 0),
            )
            const fullBuf = Buffer.concat([tagBuf, Buffer.alloc(1024 * 1024, 0)])
            await fs.writeFile(bigPath, fullBuf)
            const lyric = await extractEmbeddedLyric({
                id: 'big-1',
                path: bigPath,
                title: 'Header Test',
                artist: 'Tester',
                album: '',
                genre: '',
                size: fullBuf.length,
                extraInfo: {},
            })
            assert.strictEqual(lyric, '[00:01.00]Slice works')
        })

        await runTest('music-metadata: parses FLAC Vorbis tags and embedded lyrics via getMusicData', async () => {
            const { getMusicData } = require('../src/utils/music') as typeof import('../src/utils/music')
            const encodeVorbisString = (str: string) => {
                const buf = Buffer.from(str, 'utf-8')
                const len = Buffer.alloc(4)
                len.writeUInt32LE(buf.length, 0)
                return Buffer.concat([len, buf])
            }
            const comments = [
                'TITLE=FLAC Song',
                'ARTIST=FLAC Artist',
                'ALBUM=FLAC Album',
                'DATE=2025',
                'TRACKNUMBER=3',
                'LYRICS=[00:02.00]FLAC lyric line',
            ]
            const commentCount = Buffer.alloc(4)
            commentCount.writeUInt32LE(comments.length, 0)
            const vorbisBody = Buffer.concat([
                encodeVorbisString('musicServerTest'),
                commentCount,
                ...comments.map(encodeVorbisString),
            ])
            const streamInfoHeader = Buffer.from([0x00, 0x00, 0x00, 0x22])
            const streamInfoBody = Buffer.alloc(34, 0)
            // Sample rate 44100 Hz, 2 channels, 16 bps packed in bytes 10..17
            streamInfoBody[10] = 0x0a
            streamInfoBody[11] = 0xc4
            streamInfoBody[12] = 0x42
            streamInfoBody[13] = 0xf0

            const vorbisHeader = Buffer.alloc(4)
            vorbisHeader[0] = 0x84 // last metadata block flag + VORBIS_COMMENT (4)
            vorbisHeader[1] = (vorbisBody.length >>> 16) & 0xff
            vorbisHeader[2] = (vorbisBody.length >>> 8) & 0xff
            vorbisHeader[3] = vorbisBody.length & 0xff

            const flacBuf = Buffer.concat([
                Buffer.from('fLaC', 'ascii'),
                streamInfoHeader,
                streamInfoBody,
                vorbisHeader,
                vorbisBody,
            ])
            const flacPath = path.join(musicDir, 'sample.flac')
            await fs.writeFile(flacPath, flacBuf)

            const meta = await getMusicData(flacPath)
            assert.strictEqual(meta.title, 'FLAC Song')
            assert.strictEqual(meta.artist, 'FLAC Artist')
            assert.strictEqual(meta.album, 'FLAC Album')
            assert.strictEqual(meta.year, '2025')
            assert.strictEqual(meta.trackNumber, '3')
            const embeddedLyric = await extractEmbeddedLyric(meta)
            assert.strictEqual(embeddedLyric, '[00:02.00]FLAC lyric line')
        })

        await runTest('@seald-io/nedb: persists JSONL data and reloads updates/deletes cleanly', async () => {
            const { LibraryModel } = require('../src/model/libraryModel') as typeof import('../src/model/libraryModel')
            const { AlbumModel: NedbAlbumModel } = require('../src/model/albumModel') as typeof import('../src/model/albumModel')
            const { PlaylistModel } = require('../src/model/playlistModel') as typeof import('../src/model/playlistModel')

            const nedbDir = path.join(tmpRoot, 'nedb_persist_test')
            await fs.mkdir(nedbDir, { recursive: true })

            // Pre-seed legacy JSONL files with overwrite + $$deleted tombstone
            const libLines = [
                JSON.stringify({ _id: 'row1', id: 'm-keep', path: '/music/keep.mp3', title: 'Old Title', artist: 'Jay', album: 'A', genre: 'Pop', size: 100, keyword: 'old title jay', extraInfo: {} }),
                JSON.stringify({ _id: 'row1', id: 'm-keep', path: '/music/keep.mp3', title: 'New Title', artist: 'Jay', album: 'A', genre: 'Pop', size: 200, keyword: 'new title jay', extraInfo: {} }),
                JSON.stringify({ _id: 'row2', id: 'm-del', path: '/music/del.mp3', title: 'Deleted Song', artist: 'X', album: 'B', genre: 'Rock', size: 50, keyword: 'deleted', extraInfo: {} }),
                JSON.stringify({ _id: 'row2', $$deleted: true }),
            ]
            await fs.writeFile(path.join(nedbDir, 'libraryModel'), libLines.join('\n') + '\n', 'utf-8')
            await fs.writeFile(
                path.join(nedbDir, 'albumModel'),
                JSON.stringify({ _id: 'a1', albumId: 'alb-m', name: 'Existing Album', artist: 'Jay', musicIds: ['m-keep'] }) + '\n',
                'utf-8',
            )
            await fs.writeFile(
                path.join(nedbDir, 'playlistModel'),
                JSON.stringify({ _id: 'p1', id: 'pl-m', title: 'Existing PL', createTime: '2025-01-01', updateTime: '2025-01-01', musicIds: ['m-keep'] }) + '\n',
                'utf-8',
            )

            const lib1 = new LibraryModel(nedbDir)
            const alb1 = new NedbAlbumModel(nedbDir)
            const pl1 = new PlaylistModel(nedbDir)

            const kept = await lib1.getMusic('m-keep')
            assert.strictEqual(kept?.title, 'New Title')
            assert.strictEqual(kept?.size, 200)
            assert.strictEqual(await lib1.getMusic('m-del'), null)
            assert.strictEqual((await alb1.getAlbum('alb-m'))?.name, 'Existing Album')
            assert.strictEqual((await pl1.getPlaylist('pl-m'))?.title, 'Existing PL')

            // Write a new record and verify fresh instance reloads it from JSONL
            await lib1.updateMusic({
                id: 'm-added',
                path: '/music/added.mp3',
                title: 'Added Track',
                artist: 'Jay',
                album: 'A',
                genre: 'Pop',
                size: 300,
                extraInfo: {},
            })
            const lib2 = new LibraryModel(nedbDir)
            const reloaded = await lib2.getMusic('m-added')
            assert.strictEqual(reloaded?.title, 'Added Track')
            assert.strictEqual((await lib2.getMusicBy({ path: '/music/added.mp3' })).length, 1)
        })

        await runTest('Koa 3 integration: errorHandler + authMiddleware + compress + bodyParser + @koa/router', async () => {
            const compress = require('koa-compress')
            const bodyParser = require('koa-bodyparser')
            const { errorHandler } = require('../src/middleware/errorHandler') as typeof import('../src/middleware/errorHandler')
            const { authMiddleware } = require('../src/middleware/auth') as typeof import('../src/middleware/auth')

            const prevToken = process.env.MUSIC_SERVER_AUTH_TOKEN
            process.env.MUSIC_SERVER_AUTH_TOKEN = 'secret-test-token'

            const app = new Koa()
            const router = new Router()
            router.get('/api/ping', (ctx: any) => {
                ctx.body = { ok: true }
            })
            router.post('/api/echo', (ctx: any) => {
                ctx.body = { echoed: ctx.request.body }
            })
            router.get('/api/boom', (ctx: any) => {
                ctx.throw(418, 'teapot error')
            })

            app.use(errorHandler)
            app.use(compress({ threshold: 1024 }))
            app.use(bodyParser())
            app.use(authMiddleware)
            app.use(router.routes())

            const server = await new Promise<http.Server>(resolve => {
                const s = app.listen(0, '127.0.0.1', () => resolve(s))
            })
            try {
                const addr = server.address() as { port: number }
                const base = `http://127.0.0.1:${addr.port}`

                const pingRes = await fetch(`${base}/api/ping`)
                assert.strictEqual(pingRes.status, 200)
                assert.deepStrictEqual(await pingRes.json(), { ok: true })

                const unauthRes = await fetch(`${base}/api/echo`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ hello: 'world' }),
                })
                assert.strictEqual(unauthRes.status, 401)

                const authRes = await fetch(`${base}/api/echo`, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: 'Bearer secret-test-token',
                    },
                    body: JSON.stringify({ hello: 'world' }),
                })
                assert.strictEqual(authRes.status, 200)
                assert.deepStrictEqual(await authRes.json(), { echoed: { hello: 'world' } })

                const boomRes = await fetch(`${base}/api/boom`)
                assert.strictEqual(boomRes.status, 418)
                assert.deepStrictEqual(await boomRes.json(), { error: 'teapot error' })
            } finally {
                if (prevToken === undefined) {
                    delete process.env.MUSIC_SERVER_AUTH_TOKEN
                } else {
                    process.env.MUSIC_SERVER_AUTH_TOKEN = prevToken
                }
                await new Promise<void>(resolve => server.close(() => resolve()))
            }
        })

        await runTest('getImgThemeColors: correct height, single getImageData, descending sort, no DOM append', () => {
            const origDoc = (global as any).document
            let appendedCount = 0
            let getImageDataCalls = 0
            const createdCanvas = {
                width: 0,
                height: 0,
                getContext: () => ({
                    clearRect: () => {},
                    drawImage: () => {},
                    getImageData: (_x: number, _y: number, w: number, h: number) => {
                        getImageDataCalls++
                        const data = new Uint8ClampedArray(w * h * 4)
                        // Fill mostly red (200, 30, 30) and a few blue pixels (30, 30, 200)
                        for (let i = 0; i < w * h; i++) {
                            const isBlue = i < 5
                            data[i * 4] = isBlue ? 30 : 200
                            data[i * 4 + 1] = 30
                            data[i * 4 + 2] = isBlue ? 200 : 30
                            data[i * 4 + 3] = 255
                        }
                        return { data }
                    },
                }),
            }

            ;(global as any).document = {
                createElement: () => createdCanvas,
                body: { appendChild: () => { appendedCount++ } },
            }
            try {
                const colors = getImgThemeColors({ naturalWidth: 600, naturalHeight: 600, width: 600, height: 600 } as HTMLImageElement)
                assert.strictEqual(createdCanvas.width, 24)
                assert.strictEqual(createdCanvas.height, 24)
                assert.strictEqual(getImageDataCalls, 1)
                assert.strictEqual(appendedCount, 0)
                assert.ok(colors.length >= 2)
                assert.strictEqual(colors[0][0], 200)
                assert.strictEqual(colors[0][2], 30)
            } finally {
                ;(global as any).document = origDoc
            }
        })

        await runTest('AudioWave: repeated start() keeps single active RAF and destroy() stops cleanly', () => {
            const origRaf = (global as any).requestAnimationFrame
            const origCaf = (global as any).cancelAnimationFrame
            const origWin = (global as any).window
            const activeIds = new Set<number>()
            let nextId = 1
            let closed = false

            ;(global as any).requestAnimationFrame = () => {
                const id = nextId++
                activeIds.add(id)
                return id
            }
            ;(global as any).cancelAnimationFrame = (id: number) => {
                activeIds.delete(id)
            }
            ;(global as any).window = {
                devicePixelRatio: 1,
                AudioContext: class {
                    state = 'running'
                    destination = {}
                    createMediaElementSource() { return { connect: () => {}, disconnect: () => {} } }
                    createAnalyser() {
                        return {
                            frequencyBinCount: 512,
                            connect: () => {},
                            disconnect: () => {},
                            getByteFrequencyData: () => {},
                        }
                    }
                    resume() { return Promise.resolve() }
                    close() { closed = true; this.state = 'closed'; return Promise.resolve() }
                },
            }

            try {
                const mockCtx = {
                    clearRect: () => {},
                    beginPath: () => {},
                    moveTo: () => {},
                    lineTo: () => {},
                    fill: () => {},
                    fillStyle: '',
                }
                const mockCanvas = {
                    offsetWidth: 400,
                    offsetHeight: 300,
                    width: 0,
                    height: 0,
                    getContext: () => mockCtx,
                } as unknown as HTMLCanvasElement
                const wave = new AudioWave(mockCanvas, {} as HTMLAudioElement)
                for (let i = 0; i < 5; i++) {
                    wave.start()
                }
                assert.strictEqual(activeIds.size, 1)
                wave.destroy()
                assert.strictEqual(activeIds.size, 0)
                assert.strictEqual(closed, true)
            } finally {
                ;(global as any).requestAnimationFrame = origRaf
                ;(global as any).cancelAnimationFrame = origCaf
                ;(global as any).window = origWin
            }
        })

        await runTest('computeScanWorkerCount: low-spec safe caps and env override', () => {
            const { computeScanWorkerCount } = require('../src/utils/scanner') as typeof import('../src/utils/scanner')
            const mb = 1024 * 1024
            assert.strictEqual(computeScanWorkerCount({ envConcurrency: '', cpuCount: 1, totalMemBytes: 2048 * mb }), 1)
            assert.strictEqual(computeScanWorkerCount({ envConcurrency: '', cpuCount: 2, totalMemBytes: 2048 * mb }), 1)
            assert.strictEqual(computeScanWorkerCount({ envConcurrency: '', cpuCount: 4, totalMemBytes: 512 * mb }), 1)
            assert.strictEqual(computeScanWorkerCount({ envConcurrency: '', cpuCount: 4, totalMemBytes: 2048 * mb }), 3)
            assert.strictEqual(computeScanWorkerCount({ envConcurrency: '', cpuCount: 8, totalMemBytes: 16384 * mb }), 4)
            assert.strictEqual(computeScanWorkerCount({ envConcurrency: '6', cpuCount: 2, totalMemBytes: 512 * mb }), 6)
            assert.strictEqual(computeScanWorkerCount({ envConcurrency: '99', cpuCount: 8, totalMemBytes: 16384 * mb }), 16)
        })

        await runTest('scanDirectoryTree & shouldIgnoreEntry: ignores junk/dot files, keeps normal albums, detects covers, breaks symlink loops', async () => {
            const { scanDirectoryTree, shouldIgnoreEntry } = require('../src/utils/scanner') as typeof import('../src/utils/scanner')
            assert.strictEqual(shouldIgnoreEntry('._track.mp3'), true)
            assert.strictEqual(shouldIgnoreEntry('.DS_Store'), true)
            assert.strictEqual(shouldIgnoreEntry('@eaDir'), true)
            assert.strictEqual(shouldIgnoreEntry('raw'), true)
            assert.strictEqual(shouldIgnoreEntry('raw.mp3'), false)
            assert.strictEqual(shouldIgnoreEntry('My Raw Album'), false)
            assert.strictEqual(shouldIgnoreEntry('My Streams Album'), false)
            assert.strictEqual(shouldIgnoreEntry('customIgnore', new Set(['customIgnore'])), true)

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
            assert.strictEqual(res.rootReadable, true)
            assert.strictEqual(res.errors.length, 0)
            assert.deepStrictEqual(res.musicFiles, [path.join(albumDir, 'keep.mp3')])
            assert.strictEqual(res.dirCovers.get(albumDir), path.join(albumDir, 'cover.jpg'))
        })

        await runTest('shouldIgnorePath: handles relative ignored segments, hidden parent dirs, and outside paths', () => {
            const { shouldIgnorePath } = require('../src/utils/scanner') as typeof import('../src/utils/scanner')
            assert.strictEqual(shouldIgnorePath('/home/.local/music/Artist/Album/song.mp3', '/home/.local/music'), false)
            assert.strictEqual(shouldIgnorePath('/home/.local/music/Artist/._song.mp3', '/home/.local/music'), true)
            assert.strictEqual(shouldIgnorePath('/home/.local/music/@eaDir/song.mp3', '/home/.local/music'), true)
            assert.strictEqual(shouldIgnorePath('/home/.local/music/Artist/raw/song.flac', '/home/.local/music'), true)
            assert.strictEqual(shouldIgnorePath('/home/.local/music/raw/song.mp3', '/home/.local/music'), true)
            assert.strictEqual(shouldIgnorePath('/home/.local/music/Artist/My Raw Album/raw.mp3', '/home/.local/music'), false)
            assert.strictEqual(shouldIgnorePath('/home/.local/music/My Streams Album/song.mp3', '/home/.local/music'), false)
            assert.strictEqual(shouldIgnorePath('/other/.hidden/song.mp3', '/music'), false)
            assert.strictEqual(shouldIgnorePath('/other/.hidden/._song.mp3', '/music'), true)
            assert.strictEqual(shouldIgnorePath('/other/@eaDir/song.mp3'), true)
            assert.strictEqual(shouldIgnorePath(''), false)
        })

        await runTest('getAlbumId: preserves legacy /music MD5 and supports custom musicDir', () => {
            const crypto = require('crypto') as typeof import('crypto')
            const { getAlbumId } = require('../src/utils/album') as typeof import('../src/utils/album')
            const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex')

            assert.strictEqual(
                getAlbumId({ path: '/music/Artist/Album/track.mp3' } as any, '/music'),
                md5('ArtistAlbum'),
            )
            assert.strictEqual(
                getAlbumId({ path: '/music/track.mp3' } as any, '/music'),
                md5('root'),
            )
            assert.strictEqual(
                getAlbumId({ path: '/tmp/custom-lib/Jazz/Night/track.mp3' } as any, '/tmp/custom-lib'),
                md5('JazzNight'),
            )
        })

        await runTest('library.runScan: e2e initial scan, coverless no-reread, incremental skip, modify update, and pruneMissing', async () => {
            const coverUtil = require('../src/utils/cover') as any
            const { albumModel } = require('../src/model/albumModel') as typeof import('../src/model/albumModel')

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

            const origGenCoverInfo = coverUtil.genCoverInfo
            const coverCalls: string[] = []
            coverUtil.genCoverInfo = async (params: any) => {
                coverCalls.push(params.music.path)
                return origGenCoverInfo(params)
            }

            try {
                // Remove tracks inserted by earlier tests so pruneMissing only sees scanRoot tracks
                await libraryModel.deleteMusic('song-1', { saveToDel: false })
                await libraryModel.deleteMusic('range-1', { saveToDel: false })

                // 1. Initial scan (serial in-process)
                const s1 = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: true })
                assert.strictEqual(s1.isScanning, false)
                assert.strictEqual(s1.phase, 'idle')
                assert.strictEqual(s1.discovered, 2)
                assert.strictEqual(s1.added, 2)
                assert.strictEqual(s1.updated, 0)
                assert.strictEqual(s1.skipped, 0)
                assert.strictEqual(s1.failed, 0)
                assert.strictEqual(s1.pruned, 0)

                // genCoverInfo must NOT be called for coverless FLAC
                assert.deepStrictEqual(coverCalls, [mp3Path])
                const [song1] = await libraryModel.getMusicBy({ path: mp3Path })
                const [song2] = await libraryModel.getMusicBy({ path: flacPath })
                assert.ok(song1?.coverUrl)
                assert.strictEqual(typeof song1?.mtimeMs, 'number')
                assert.strictEqual(song2?.title, 'Scan Two')
                assert.strictEqual(song2?.coverUrl, undefined)

                // 2. Incremental rescan skips both unchanged tracks
                const s2 = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: true })
                assert.strictEqual(s2.discovered, 2)
                assert.strictEqual(s2.added, 0)
                assert.strictEqual(s2.updated, 0)
                assert.strictEqual(s2.skipped, 2)
                assert.strictEqual(s2.pruned, 0)

                // 3. Modified track triggers update
                await fs.writeFile(flacPath, makeFlac('Scan Two Modified', 'ArtistB', 'AlbumB'))
                const future = new Date(Date.now() + 5000)
                await fs.utimes(flacPath, future, future)
                const s3 = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: true })
                assert.strictEqual(s3.updated, 1)
                assert.strictEqual(s3.skipped, 1)
                assert.strictEqual(s3.added, 0)
                const [song2Updated] = await libraryModel.getMusicBy({ path: flacPath })
                assert.strictEqual(song2Updated?.title, 'Scan Two Modified')

                // 4. Auto-prune historical ignored records even when pruneMissing=false, while keeping normal missing tracks
                const hiddenPath = path.join(albumADir, '._hidden.mp3')
                const eaPath = path.join(scanRoot, '@eaDir', 'skip.mp3')
                const missingNormalPath = path.join(scanRoot, 'MissingNormal', 'gone.mp3')
                await libraryModel.bulkUpsert([
                    { id: 'hidden-1', path: hiddenPath, title: '._hidden', artist: 'X', album: 'A', genre: '', size: 10, extraInfo: {} },
                    { id: 'ea-1', path: eaPath, title: 'skip', artist: 'X', album: 'A', genre: '', size: 10, extraInfo: {} },
                    { id: 'miss-1', path: missingNormalPath, title: 'Gone', artist: 'X', album: 'M', genre: '', size: 10, extraInfo: {} },
                ])
                const sIgnore = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: false })
                assert.strictEqual(sIgnore.pruned, 2)
                assert.strictEqual((await libraryModel.getMusicBy({ path: hiddenPath })).length, 0)
                assert.strictEqual((await libraryModel.getMusicBy({ path: eaPath })).length, 0)
                assert.strictEqual((await libraryModel.getMusicBy({ path: missingNormalPath })).length, 1)
                await libraryModel.deleteMusic('miss-1', { saveToDel: false })

                // 5. Prune missing track and empty album
                const albumBId = song2Updated?.albumId
                assert.ok(albumBId)
                await fs.unlink(flacPath)
                const s4 = await library.runScan({ musicDir: scanRoot, workerCount: 1, pruneMissing: true })
                assert.strictEqual(s4.pruned, 1)
                assert.strictEqual(s4.skipped, 1)
                assert.strictEqual((await libraryModel.getMusicBy({ path: flacPath })).length, 0)
                assert.strictEqual(await libraryModel.getDeletedMusic({ path: flacPath }), null)
                assert.strictEqual(await albumModel.getAlbum(albumBId!), null)

                // 6. Fast pruneOnly mode: removes raw/ignored & missing tracks without parsing new files
                const newUnparsedPath = path.join(albumADir, 'new-unparsed.mp3')
                await fs.writeFile(newUnparsedPath, ID3.write({ title: 'Should Not Parse', artist: 'ArtistA', album: 'AlbumA' }, Buffer.alloc(512, 0x11)))
                const rawDbPath = path.join(scanRoot, 'ArtistA', 'raw', 'old-raw.flac')
                const missingPruneOnlyPath = path.join(scanRoot, 'GoneDir', 'gone2.mp3')
                await libraryModel.bulkUpsert([
                    { id: 'raw-1', path: rawDbPath, title: 'Raw Track', artist: 'ArtistA', album: 'A', genre: '', size: 10, extraInfo: {} },
                    { id: 'miss-2', path: missingPruneOnlyPath, title: 'Gone 2', artist: 'ArtistA', album: 'A', genre: '', size: 10, extraInfo: {} },
                ])
                const sPruneOnly = await library.runScan({ musicDir: scanRoot, pruneOnly: true })
                assert.strictEqual(sPruneOnly.queued, 0)
                assert.strictEqual(sPruneOnly.added, 0)
                assert.strictEqual(sPruneOnly.updated, 0)
                assert.strictEqual(sPruneOnly.pruned, 2)
                assert.strictEqual((await libraryModel.getMusicBy({ path: rawDbPath })).length, 0)
                assert.strictEqual((await libraryModel.getMusicBy({ path: missingPruneOnlyPath })).length, 0)
                assert.strictEqual((await libraryModel.getMusicBy({ path: newUnparsedPath })).length, 0)
                await fs.unlink(newUnparsedPath)

                // 7. No-op removeMusicFromAlbum returns false, bulkRemoveMusicFromAlbums removes in one pass
                await albumModel.updateAlbum({
                    albumInfo: { albumId: 'alb-bulk-rm', name: 'Bulk', artist: 'T', musicIds: ['x1', 'x2', 'x3'] },
                })
                assert.strictEqual(await albumModel.removeMusicFromAlbum('alb-bulk-rm', 'not-exist'), false)
                const bulkRemoved = await albumModel.bulkRemoveMusicFromAlbums(new Map([
                    ['alb-bulk-rm', new Set(['x1', 'x3'])],
                ]))
                assert.strictEqual(bulkRemoved, 1)
                assert.deepStrictEqual((await albumModel.getAlbum('alb-bulk-rm'))?.musicIds, ['x2'])
            } finally {
                coverUtil.genCoverInfo = origGenCoverInfo
            }
        })

        await runTest('SSE /api/scan/events: streams live events, supports refresh snapshot & Last-Event-ID replay, closes cleanly', async () => {
            const { libraryApiRoute } = require('../src/routers/apis/libraryApi') as typeof import('../src/routers/apis/libraryApi')

            const app = new Koa()
            const router = new Router()
            router.use('/api', libraryApiRoute.routes(), libraryApiRoute.allowedMethods())
            app.use(router.routes())

            const server = await new Promise<http.Server>(resolve => {
                const s = app.listen(0, '127.0.0.1', () => resolve(s))
            })
            const addr = server.address() as { port: number }
            const baseUrl = `http://127.0.0.1:${addr.port}/api/scan/events`

            const parseSseBlock = (block: string) => {
                let id: number | undefined
                let event = 'message'
                let dataRaw = ''
                for (const line of block.split('\n')) {
                    if (line.startsWith('id:')) id = Number.parseInt(line.slice(3).trim(), 10)
                    else if (line.startsWith('event:')) event = line.slice(6).trim()
                    else if (line.startsWith('data:')) dataRaw += line.slice(5).trim()
                }
                if (!dataRaw) return null
                return { id, event, data: JSON.parse(dataRaw) }
            }

            const readSseFrames = async (
                url: string,
                headers: Record<string, string>,
                stopWhen: (events: Array<{ id?: number; event: string; data: any }>) => boolean,
                onAfterSnapshot?: () => Promise<void>,
            ) => {
                const ac = new AbortController()
                const events: Array<{ id?: number; event: string; data: any }> = []
                let afterSnapshotCalled = false
                const resp = await fetch(url, { headers, signal: ac.signal })
                assert.strictEqual(resp.status, 200)
                assert.ok(resp.headers.get('content-type')?.includes('text/event-stream'))

                const reader = resp.body!.getReader()
                const decoder = new TextDecoder()
                let buffer = ''
                try {
                    while (true) {
                        const { value, done } = await reader.read()
                        if (done) break
                        buffer += decoder.decode(value, { stream: true })
                        let sepIdx: number
                        while ((sepIdx = buffer.indexOf('\n\n')) >= 0) {
                            const block = buffer.slice(0, sepIdx)
                            buffer = buffer.slice(sepIdx + 2)
                            const parsed = parseSseBlock(block)
                            if (!parsed) continue
                            events.push(parsed)
                            if (parsed.event === 'snapshot' && onAfterSnapshot && !afterSnapshotCalled) {
                                afterSnapshotCalled = true
                                void onAfterSnapshot()
                            }
                            if (stopWhen(events)) {
                                return events
                            }
                        }
                    }
                } catch (err: any) {
                    if (err?.name !== 'AbortError') throw err
                } finally {
                    ac.abort()
                    reader.releaseLock()
                }
                return events
            }

            try {
                const sseScanDir = path.join(tmpRoot, 'sse_scan_music')
                await fs.mkdir(sseScanDir, { recursive: true })
                await fs.writeFile(
                    path.join(sseScanDir, 'sse-track.mp3'),
                    ID3.write({ title: 'SSE Track', artist: 'SSE Artist', album: 'SSE Album' }, Buffer.alloc(512, 0x44)),
                )

                const liveEvents = await readSseFrames(
                    baseUrl,
                    {},
                    (evs) => evs.some(e => e.event === 'done'),
                    async () => {
                        await library.runScan({ musicDir: sseScanDir, workerCount: 1 })
                    },
                )
                assert.ok(liveEvents.some(e => e.event === 'snapshot'))
                assert.ok(liveEvents.some(e => e.event === 'status'))
                const liveLogs = liveEvents.filter(e => e.event === 'log')
                assert.ok(liveLogs.length >= 2)
                assert.ok(liveEvents.some(e => e.event === 'done' && e.data?.added === 1))

                // Refresh reconnect (no Last-Event-ID): returns reset=true with full buffered logs
                const refreshEvents = await readSseFrames(baseUrl, {}, evs => evs.some(e => e.event === 'snapshot'))
                const refreshSnap = refreshEvents[0]
                assert.strictEqual(refreshSnap.event, 'snapshot')
                assert.strictEqual(refreshSnap.data.reset, true)
                assert.strictEqual(refreshSnap.data.logs.length, liveLogs.length)

                // Incremental reconnect with Last-Event-ID: only returns logs strictly after that ID
                const pivotId = liveLogs[0].id!
                const replayEvents = await readSseFrames(
                    baseUrl,
                    { 'Last-Event-ID': String(pivotId) },
                    evs => evs.some(e => e.event === 'snapshot'),
                )
                const replaySnap = replayEvents[0]
                assert.strictEqual(replaySnap.event, 'snapshot')
                assert.strictEqual(replaySnap.data.reset, false)
                assert.strictEqual(replaySnap.data.logs.length, liveLogs.length - 1)
                assert.ok(replaySnap.data.logs.every((l: any) => l.id > pivotId))

                // closeSseClients ends open stream cleanly
                const closePromise = readSseFrames(
                    baseUrl,
                    {},
                    () => false,
                    async () => {
                        library.closeSseClients()
                    },
                )
                const closedEvents = await closePromise
                assert.strictEqual(closedEvents[0]?.event, 'snapshot')
            } finally {
                library.closeSseClients()
                await new Promise<void>(resolve => server.close(() => resolve()))
            }
        })

        await runTest('genMusicKeyword: safely coerces non-string metadata fields without throwing', async () => {
            const { genMusicKeyword } = require('../src/utils/music') as typeof import('../src/utils/music')
            const kw = genMusicKeyword({
                id: 'kw-1',
                path: '/music/ArtistX/AlbumY/Track01.mp3',
                title: 12345 as any,
                artist: ['Jay', 'Chou'] as any,
                album: { text: 'Fantasy' } as any,
                genre: ['Pop', 17] as any,
                size: 100,
                extraInfo: {},
            })
            assert.ok(kw.includes('12345'))
            assert.ok(kw.includes('jay chou'))
            assert.ok(kw.includes('fantasy'))
            assert.ok(kw.includes('pop 17'))
            assert.ok(kw.includes('track01'))
        })

        await runTest('updateMusicID3: non-MP3 ffmpeg writeback args & round-trip (.mp4, .flac, .wav)', async () => {
            const { execFile } = require('child_process') as typeof import('child_process')
            const { promisify } = require('util') as typeof import('util')
            const execFileAsync = promisify(execFile)
            const { buildFfmpegMetadataArgs, updateMusicID3 } = require('../src/utils/file') as typeof import('../src/utils/file')
            const { getMusicData } = require('../src/utils/music') as typeof import('../src/utils/music')

            // Verify argument construction
            const mp4Args = buildFfmpegMetadataArgs('/music/a.mp4', '/music/.a.tmp.mp4', {
                title: '中国话',
                artist: 'S.H.E',
                album: 'Play',
                year: '2007',
                genre: 'Pop',
                trackNumber: '1',
            })
            assert.ok(mp4Args.includes('-movflags'))
            assert.ok(mp4Args.includes('+faststart'))
            assert.ok(mp4Args.includes('title=中国话'))
            assert.ok(mp4Args.includes('artist=S.H.E'))
            assert.ok(mp4Args.includes('album=Play'))
            assert.ok(mp4Args.includes('date=2007'))

            // Check if ffmpeg is installed on this host for real round-trip verification
            let hasFfmpeg = false
            try {
                await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 })
                hasFfmpeg = true
            } catch {
                hasFfmpeg = false
            }

            if (hasFfmpeg) {
                const tagDir = path.join(tmpRoot, 'non_mp3_tags')
                await fs.mkdir(tagDir, { recursive: true })

                const fixtures: Array<{ ext: string; genArgs: string[] }> = [
                    { ext: '.mp4', genArgs: ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.2', '-c:a', 'aac'] },
                    { ext: '.flac', genArgs: ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.2', '-c:a', 'flac'] },
                    { ext: '.wav', genArgs: ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.2', '-c:a', 'pcm_s16le'] },
                ]

                for (const fx of fixtures) {
                    const filePath = path.join(tagDir, `sample${fx.ext}`)
                    await execFileAsync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...fx.genArgs, filePath])
                    const ok = await updateMusicID3(filePath, {
                        title: '中国话',
                        artist: 'S.H.E',
                        album: 'Play',
                        year: '2007',
                        genre: 'Pop',
                    })
                    assert.strictEqual(ok, true, `expected updateMusicID3 to succeed for ${fx.ext}`)
                    const parsed = await getMusicData(filePath, { extractCover: false })
                    assert.strictEqual(parsed.title, '中国话', `title mismatch for ${fx.ext}`)
                    assert.strictEqual(parsed.artist, 'S.H.E', `artist mismatch for ${fx.ext}`)
                    assert.strictEqual(parsed.album, 'Play', `album mismatch for ${fx.ext}`)
                }
            }
        })
        await runTest('transcode: query flag, >20MB lossless threshold, source-path cache mapping & args', async () => {
            const {
                TRANSCODE_SIZE_THRESHOLD_BYTES,
                buildMp3TranscodeArgs,
                getTranscodeCachePath,
                isTranscodeQueryEnabled,
                shouldTranscodeToMp3,
            } = require('../src/utils/transcode') as typeof import('../src/utils/transcode')

            assert.strictEqual(isTranscodeQueryEnabled('1'), true)
            assert.strictEqual(isTranscodeQueryEnabled('true'), true)
            assert.strictEqual(isTranscodeQueryEnabled('on'), true)
            assert.strictEqual(isTranscodeQueryEnabled('mp3'), true)
            assert.strictEqual(isTranscodeQueryEnabled('0'), false)
            assert.strictEqual(isTranscodeQueryEnabled('false'), false)
            assert.strictEqual(isTranscodeQueryEnabled(undefined), false)

            assert.strictEqual(shouldTranscodeToMp3('/music/a.flac', TRANSCODE_SIZE_THRESHOLD_BYTES + 1, true), true)
            assert.strictEqual(shouldTranscodeToMp3('/music/a.wav', TRANSCODE_SIZE_THRESHOLD_BYTES + 100, true), true)
            assert.strictEqual(shouldTranscodeToMp3('/music/a.flac', TRANSCODE_SIZE_THRESHOLD_BYTES, true), false)
            assert.strictEqual(shouldTranscodeToMp3('/music/a.flac', TRANSCODE_SIZE_THRESHOLD_BYTES + 1, false), false)
            assert.strictEqual(shouldTranscodeToMp3('/music/a.mp3', TRANSCODE_SIZE_THRESHOLD_BYTES + 1, true), false)
            // Video containers transcode to audio-only MP3 regardless of 20MB threshold when transcode=1
            assert.strictEqual(shouldTranscodeToMp3('/music/mv.mp4', 5 * 1024 * 1024, true), true)
            assert.strictEqual(shouldTranscodeToMp3('/music/mv.mkv', 1024, true), true)
            assert.strictEqual(shouldTranscodeToMp3('/music/mv.mp4', 5 * 1024 * 1024, false), false)
            assert.strictEqual(shouldTranscodeToMp3('/music/mv.mp4', 0, true), false)

            const insideCache = getTranscodeCachePath('/music/Artist/Album/Track.flac', {
                musicDir: '/music',
                cacheDir: '/config/transcode_cache',
            })
            assert.strictEqual(insideCache, path.join('/config/transcode_cache', 'Artist', 'Album', 'Track.mp3'))

            const extCache1 = getTranscodeCachePath('/other/dir/Track.flac', {
                musicDir: '/music',
                cacheDir: '/config/transcode_cache',
            })
            const extCache2 = getTranscodeCachePath('/other/dir/Track.flac', {
                musicDir: '/music',
                cacheDir: '/config/transcode_cache',
            })
            assert.strictEqual(extCache1, extCache2)
            assert.ok(extCache1.startsWith(path.join('/config/transcode_cache', '_external')))
            assert.ok(extCache1.endsWith('.mp3'))

            const args = buildMp3TranscodeArgs('/music/a.flac', 'pipe:1')
            assert.ok(args.includes('libmp3lame'))
            assert.ok(args.includes('320k'))
            assert.ok(args.includes('-vn'))
            assert.strictEqual(args[args.length - 1], 'pipe:1')

            // FILO slot pool: job 1 & 2 stay running, job 3 evicts job 2 while keeping job 1
            const { FiloSlotPool } = require('../src/utils/transcode') as typeof import('../src/utils/transcode')
            const cancelled: string[] = []
            const pool = new FiloSlotPool<{ id: string; cancel: () => void }>(2)
            const j1 = { id: 'j1', cancel: () => cancelled.push('j1') }
            const j2 = { id: 'j2', cancel: () => cancelled.push('j2') }
            const j3 = { id: 'j3', cancel: () => cancelled.push('j3') }
            const j4 = { id: 'j4', cancel: () => cancelled.push('j4') }

            assert.strictEqual(pool.register(j1), null)
            assert.strictEqual(pool.register(j2), null)
            assert.strictEqual(pool.size, 2)
            assert.strictEqual(pool.register(j3), j2)
            assert.deepStrictEqual(cancelled, ['j2'])
            assert.strictEqual(pool.size, 2)

            pool.remove(j1)
            assert.strictEqual(pool.size, 1)
            assert.strictEqual(pool.register(j4), null)
            assert.strictEqual(pool.size, 2)
        })

        await runTest('updateMusic & updateMeta: stale prevId deduplicates by id/path and concurrent updates serialize cleanly', async () => {
            const { LibraryModel } = require('../src/model/libraryModel') as typeof import('../src/model/libraryModel')
            const dedupDbDir = path.join(tmpRoot, 'dedup_update_test')
            await fs.mkdir(dedupDbDir, { recursive: true })
            const model = new LibraryModel(dedupDbDir)

            await model.updateMusic({
                id: 'id-old',
                path: '/music/dedup/song.mp3',
                title: 'Original',
                artist: 'Artist',
                album: 'Album',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            })

            // Rename id-old -> id-new
            await model.updateMusic({
                id: 'id-new',
                path: '/music/dedup/song.mp3',
                title: 'Updated 1',
                artist: 'Artist',
                album: 'Album',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            }, { prevId: 'id-old' })

            // Stale prevId with existing music.id must update in place (no duplicate)
            await model.updateMusic({
                id: 'id-new',
                path: '/music/dedup/song.mp3',
                title: 'Updated 2',
                artist: 'Artist',
                album: 'Album',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            }, { prevId: 'id-old' })

            // Stale prevId with a DIFFERENT music.id but existing path must also update in place
            await model.updateMusic({
                id: 'id-newer',
                path: '/music/dedup/song.mp3',
                title: 'Updated 3',
                artist: 'Artist',
                album: 'Album',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            }, { prevId: 'id-old' })

            const byPath = await model.getMusicBy({ path: '/music/dedup/song.mp3' })
            assert.strictEqual(byPath.length, 1)
            assert.strictEqual(byPath[0].id, 'id-newer')
            assert.strictEqual(byPath[0].title, 'Updated 3')

            // Concurrent updateMeta calls on the same musicId must leave exactly 1 row
            const metaPath = path.join(musicDir, 'concurrent-meta.mp3')
            const mp3Buf = ID3.write({ title: 'Before', artist: 'Artist', album: 'Album' }, Buffer.alloc(256, 0x22))
            await fs.writeFile(metaPath, mp3Buf)
            const { getMusicData } = require('../src/utils/music') as typeof import('../src/utils/music')
            const initialMeta = await getMusicData(metaPath, { extractCover: false })
            await libraryModel.updateMusic(initialMeta)

            const results = await Promise.all([
                library.updateMeta(initialMeta.id, { title: 'After A', artist: 'Artist', album: 'Album' }),
                library.updateMeta(initialMeta.id, { title: 'After B', artist: 'Artist', album: 'Album' }),
            ])
            const afterRows = await libraryModel.getMusicBy({ path: metaPath })
            assert.strictEqual(afterRows.length, 1)
            assert.strictEqual(results.filter(Boolean).length, 1)
            assert.ok(afterRows[0].title === 'After A' || afterRows[0].title === 'After B')
        })
    } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true })
    }

    console.log('\nALL CORE UNIT TESTS PASSED')
}

main().catch(err => {
    console.error('CORE TEST FAILED:', err)
    process.exit(1)
})
