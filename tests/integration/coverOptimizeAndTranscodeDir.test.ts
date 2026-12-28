import { spawnSync } from 'child_process'
import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import Koa from 'koa'
import Router from '@koa/router'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { parseImageDimensions } from '../../src/utils/imageDimensions'

const hasFfmpeg = (): boolean => {
    const res = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' })
    return res.status === 0
}

const generateTestImage = (outputPath: string, width: number, height: number, codec: 'png' | 'mjpeg', source = 'testsrc') => {
    const filter = source === 'noise'
        ? `nullsrc=size=${width}x${height}:rate=1,geq=random(1)*255:128:128`
        : `testsrc=size=${width}x${height}:rate=1`
    const res = spawnSync('ffmpeg', [
        '-y', '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', filter,
        '-frames:v', '1',
        '-c:v', codec,
        '-f', 'image2',
        outputPath,
    ], { encoding: 'utf8' })
    if (res.status !== 0) {
        throw new Error(`ffmpeg failed to generate test image: ${res.stderr}`)
    }
}

describe('cover optimization & transcode dir integration', () => {
    let tmpRoot: string
    let configDir: string
    let musicDir: string
    let customTranscodeDir: string

    let albumModel: typeof import('../../src/model/albumModel').albumModel
    let albumCoverFileHandler: typeof import('../../src/routers/file').albumCoverFileHandler
    let resolveCoverFile: typeof import('../../src/utils/coverOptimize').resolveCoverFile
    let clearSmallCoverMemo: typeof import('../../src/utils/coverOptimize').clearSmallCoverMemo
    let COVER_MAX_BYTES: number
    let COVER_MAX_DIMENSION: number
    let getTranscodeCachePath: typeof import('../../src/utils/transcode').getTranscodeCachePath

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-cover-opt-'))
        configDir = path.join(tmpRoot, 'config')
        musicDir = path.join(tmpRoot, 'music')
        customTranscodeDir = path.join(tmpRoot, 'custom-transcode')
        await fs.mkdir(path.join(configDir, 'cover'), { recursive: true })
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir
        delete process.env.MUSIC_SERVER_TRANSCODE_DIR
        delete process.env.MUSIC_SERVER_TRANSCODE_CACHE_DIR

        ;({ albumModel } = await import('../../src/model/albumModel'))
        ;({ albumCoverFileHandler } = await import('../../src/routers/file'))
        ;({
            resolveCoverFile,
            clearSmallCoverMemo,
            COVER_MAX_BYTES,
            COVER_MAX_DIMENSION,
        } = await import('../../src/utils/coverOptimize'))
        ;({ getTranscodeCachePath } = await import('../../src/utils/transcode'))
    })

    afterAll(async () => {
        delete process.env.MUSIC_SERVER_TRANSCODE_DIR
        delete process.env.MUSIC_SERVER_TRANSCODE_CACHE_DIR
        clearSmallCoverMemo?.()
        albumModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('uses default transcode_cache under CONFIG_DIR when unconfigured and configured dir when set', () => {
        const trackPath = path.join(musicDir, 'Artist', 'Album', '01.flac')

        const defaultPath = getTranscodeCachePath(trackPath)
        expect(defaultPath).toBe(path.join(configDir, 'transcode_cache', 'Artist', 'Album', '01.mp3'))

        process.env.MUSIC_SERVER_TRANSCODE_DIR = customTranscodeDir
        try {
            const customPath = getTranscodeCachePath(trackPath)
            expect(customPath).toBe(path.join(customTranscodeDir, 'Artist', 'Album', '01.mp3'))
        } finally {
            delete process.env.MUSIC_SERVER_TRANSCODE_DIR
        }
    })

    it.skipIf(!hasFfmpeg())('optimizes and caches oversized covers while passing through small covers', async () => {
        const largeCoverPath = path.join(configDir, 'cover', 'large-album.jpg')
        const smallCoverPath = path.join(configDir, 'cover', 'small-album.jpg')
        const heavySmallDimPath = path.join(configDir, 'cover', 'heavy-small-dim.jpg')

        generateTestImage(largeCoverPath, 900, 600, 'png')
        generateTestImage(smallCoverPath, 300, 300, 'mjpeg')
        generateTestImage(heavySmallDimPath, 480, 480, 'png', 'noise')

        const heavyStat = await fs.stat(heavySmallDimPath)
        expect(heavyStat.size).toBeGreaterThan(COVER_MAX_BYTES)

        await albumModel.updateAlbum({
            albumInfo: {
                albumId: 'large-album',
                name: 'Large Album',
                artist: 'Tester',
                coverUrl: largeCoverPath,
            },
        })
        await albumModel.updateAlbum({
            albumInfo: {
                albumId: 'small-album',
                name: 'Small Album',
                artist: 'Tester',
                coverUrl: smallCoverPath,
            },
        })

        const app = new Koa()
        const router = new Router()
        router.get('/file/album_cover/:albumId', albumCoverFileHandler)
        app.use(router.routes())

        const server = await new Promise<http.Server>((resolve) => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s))
        })

        try {
            const addr = server.address() as { port: number }
            const baseUrl = `http://127.0.0.1:${addr.port}`

            // 1. Large cover: first request -> miss (transcoded & cached)
            const res1 = await fetch(`${baseUrl}/file/album_cover/large-album`)
            expect(res1.status).toBe(200)
            expect(res1.headers.get('x-cover-cache')).toBe('miss')
            const buf1 = Buffer.from(await res1.arrayBuffer())
            const dims1 = parseImageDimensions(buf1)
            expect(dims1).not.toBeNull()
            expect(dims1!.width).toBeLessThanOrEqual(COVER_MAX_DIMENSION)
            expect(dims1!.height).toBeLessThanOrEqual(COVER_MAX_DIMENSION)
            expect(buf1.length).toBeLessThanOrEqual(COVER_MAX_BYTES)

            // 2. Large cover: second request -> hit
            const res2 = await fetch(`${baseUrl}/file/album_cover/large-album`)
            expect(res2.status).toBe(200)
            expect(res2.headers.get('x-cover-cache')).toBe('hit')
            const buf2 = Buffer.from(await res2.arrayBuffer())
            expect(buf2.length).toBe(buf1.length)

            // 3. Large cover with ?raw=1 -> original unmodified
            const resRaw = await fetch(`${baseUrl}/file/album_cover/large-album?raw=1`)
            expect(resRaw.status).toBe(200)
            expect(resRaw.headers.get('x-cover-cache')).toBe('raw')
            const bufRaw = Buffer.from(await resRaw.arrayBuffer())
            const dimsRaw = parseImageDimensions(bufRaw)
            expect(dimsRaw).toEqual({ width: 900, height: 600, format: 'png' })

            // 4. Small cover -> passthrough (not transcoded)
            const resSmall = await fetch(`${baseUrl}/file/album_cover/small-album`)
            expect(resSmall.status).toBe(200)
            expect(resSmall.headers.get('x-cover-cache')).toBe('passthrough')
            const bufSmall = Buffer.from(await resSmall.arrayBuffer())
            expect(parseImageDimensions(bufSmall)).toEqual({ width: 300, height: 300, format: 'jpeg' })

            // 5. Heavy (>200KB) image with <=500px dimensions -> compressed within 200KB without upscaling
            const resolvedHeavy = await resolveCoverFile(heavySmallDimPath)
            expect(resolvedHeavy).not.toBeNull()
            expect(resolvedHeavy!.cacheStatus).toBe('miss')
            expect(resolvedHeavy!.stat.size).toBeLessThanOrEqual(COVER_MAX_BYTES)
            const heavyOutBuf = await fs.readFile(resolvedHeavy!.filePath)
            const heavyOutDims = parseImageDimensions(heavyOutBuf)
            expect(heavyOutDims).toEqual({ width: 480, height: 480, format: 'jpeg' })
        } finally {
            await new Promise<void>((resolve) => server.close(() => resolve()))
        }
    })
})
