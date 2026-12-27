import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import { PassThrough } from 'stream'
import Koa from 'koa'
import Router from '@koa/router'
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'

describe('musicFileHandler transcode cache-miss streaming', () => {
    let tmpRoot: string
    let musicDir: string
    let libraryModel: typeof import('../../src/model/libraryModel').libraryModel
    let musicFileHandler: typeof import('../../src/routers/file').musicFileHandler
    let transcodeModule: typeof import('../../src/utils/transcode')

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-transcode-route-'))
        const configDir = path.join(tmpRoot, 'config')
        musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        transcodeModule = await import('../../src/utils/transcode')
        ;({ libraryModel } = await import('../../src/model/libraryModel'))
        ;({ musicFileHandler } = await import('../../src/routers/file'))
    })

    afterAll(async () => {
        vi.restoreAllMocks()
        libraryModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('returns 200 with Accept-Ranges: none on cache miss even when Range: bytes=0-1 is requested', async () => {
        const videoPath = path.join(musicDir, 'live.mp4')
        await fs.writeFile(videoPath, Buffer.from('fake-mp4-data'))
        await libraryModel.updateMusic({
            id: 'tc-ios-probe-1',
            path: videoPath,
            title: 'Live Clip',
            artist: 'Tester',
            album: 'Concert',
            genre: 'Pop',
            size: 13,
            extraInfo: {},
        })

        const detachClient = vi.fn()
        const spy = vi
            .spyOn(transcodeModule, 'startStreamingTranscodeAndCache')
            .mockImplementation(async () => {
                const stream = new PassThrough()
                stream.end(Buffer.from('ID3-mock-mp3-stream'))
                return {
                    stream,
                    detachClient,
                    completion: Promise.resolve('/tmp/mock.mp3'),
                }
            })

        const app = new Koa()
        const router = new Router()
        router.get('/file/music/:id', musicFileHandler)
        app.use(router.routes())

        const server = await new Promise<http.Server>((resolve) => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s))
        })

        try {
            const addr = server.address() as { port: number }
            const res = await fetch(
                `http://127.0.0.1:${addr.port}/file/music/tc-ios-probe-1?transcode=1`,
                { headers: { Range: 'bytes=0-1' } },
            )
            expect(res.status).toBe(200)
            expect(res.headers.get('accept-ranges')).toBe('none')
            expect(res.headers.get('content-type')).toContain('audio/mpeg')
            expect(res.headers.get('cache-control')).toBe('no-store')
            expect(res.headers.get('x-transcode-cache')).toBe('stream-miss')
            expect(await res.text()).toBe('ID3-mock-mp3-stream')
            expect(spy).toHaveBeenCalledTimes(1)
        } finally {
            spy.mockRestore()
            await new Promise<void>((resolve) => server.close(() => resolve()))
        }
    })
})
