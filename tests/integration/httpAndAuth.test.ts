import fs from 'fs/promises'
import http from 'http'
import os from 'os'
import path from 'path'
import { Readable } from 'stream'
import Koa from 'koa'
import Router from '@koa/router'
import compress from 'koa-compress'
import bodyParser from 'koa-bodyparser'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { isPathInsideDir } from '../../src/utils/security'
import { uploader } from '../../src/utils/uploadUtil'
import { errorHandler } from '../../src/middleware/errorHandler'
import { authMiddleware } from '../../src/middleware/auth'
import { route } from '../../src/routers'
import { setServerShuttingDown } from '../../src/routers/health'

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

describe('HTTP Range, uploadUtil, and Koa 3 middleware integration', () => {
    let tmpRoot: string
    let musicDir: string
    let libraryModel: typeof import('../../src/model/libraryModel').libraryModel
    let musicFileHandler: typeof import('../../src/routers/file').musicFileHandler

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-http-auth-'))
        const configDir = path.join(tmpRoot, 'config')
        musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        ;({ libraryModel } = await import('../../src/model/libraryModel'))
        ;({ musicFileHandler } = await import('../../src/routers/file'))
    })

    afterAll(async () => {
        libraryModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('uploadUtil auto-creates dir, sanitizes traversal name, and rejects bad ext & oversize', async () => {
        const uploadDir = path.join(tmpRoot, 'uploads_auto')
        const imgData = Buffer.from('fake-jpeg-bytes')

        const badExtReq = buildMultipartRequest('evil.sh', Buffer.from('echo hi'), 'text/plain')
        const badExtRes = await uploader({ uploadFolder: uploadDir, req: badExtReq })
        expect(badExtRes.success).toBe(false)
        expect(badExtRes.statusCode).toBe(400)

        const bigReq = buildMultipartRequest('big.jpg', Buffer.alloc(128, 1))
        const bigRes = await uploader({ uploadFolder: uploadDir, req: bigReq, limitSize: 64 })
        expect(bigRes.success).toBe(false)
        expect(bigRes.statusCode).toBe(413)

        const traversalReq = buildMultipartRequest('../../pwned.jpg', imgData)
        const okRes = await uploader({ uploadFolder: uploadDir, req: traversalReq })
        expect(okRes.success).toBe(true)
        expect(okRes.filename && /^[0-9a-f-]+\.jpg$/.test(okRes.filename)).toBeTruthy()
        expect(isPathInsideDir(uploadDir, path.join(uploadDir, okRes.filename!))).toBe(true)
        const outsideCheck = await fs.stat(path.join(tmpRoot, 'pwned.jpg')).catch(() => null)
        expect(outsideCheck).toBeNull()
    })

    it('file router serves async HTTP Range GET/HEAD with ETag and 416', async () => {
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
            expect(headRes.status).toBe(200)
            expect(headRes.headers.get('etag')).toBeTruthy()
            expect(headRes.headers.get('content-length')).toBe(String(content.length))

            const rangeRes = await fetch(baseUrl, { headers: { Range: 'bytes=10-15' } })
            expect(rangeRes.status).toBe(206)
            expect(rangeRes.headers.get('content-range')).toBe(`bytes 10-15/${content.length}`)
            expect(await rangeRes.text()).toBe('ABCDEF')

            const badRangeRes = await fetch(baseUrl, { headers: { Range: 'bytes=999-1000' } })
            expect(badRangeRes.status).toBe(416)
        } finally {
            await new Promise<void>(resolve => server.close(() => resolve()))
        }
    })

    it('Koa 3 middleware pipeline: errorHandler + authMiddleware + compress + bodyParser + @koa/router', async () => {
        const prevToken = process.env.MUSIC_SERVER_AUTH_TOKEN
        process.env.MUSIC_SERVER_AUTH_TOKEN = 'secret-test-token'

        const app = new Koa()
        const router = new Router()
        router.get('/api/ping', (ctx) => {
            ctx.body = { ok: true }
        })
        router.post('/api/echo', (ctx) => {
            ctx.body = { echoed: (ctx.request as unknown as { body: unknown }).body }
        })
        router.get('/api/boom', (ctx) => {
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
            expect(pingRes.status).toBe(200)
            expect(await pingRes.json()).toEqual({ ok: true })

            const unauthRes = await fetch(`${base}/api/echo`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hello: 'world' }),
            })
            expect(unauthRes.status).toBe(401)

            const authRes = await fetch(`${base}/api/echo`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: 'Bearer secret-test-token',
                },
                body: JSON.stringify({ hello: 'world' }),
            })
            expect(authRes.status).toBe(200)
            expect(await authRes.json()).toEqual({ echoed: { hello: 'world' } })

            const boomRes = await fetch(`${base}/api/boom`)
            expect(boomRes.status).toBe(418)
            expect(await boomRes.json()).toEqual({ error: 'teapot error' })
        } finally {
            if (prevToken === undefined) delete process.env.MUSIC_SERVER_AUTH_TOKEN
            else process.env.MUSIC_SERVER_AUTH_TOKEN = prevToken
            await new Promise<void>(resolve => server.close(() => resolve()))
        }
    })

    it('health endpoints (/health and /api/health) bypass auth and return 503 when shutting down', async () => {
        const prevToken = process.env.MUSIC_SERVER_AUTH_TOKEN
        process.env.MUSIC_SERVER_AUTH_TOKEN = 'secret-test-token'

        const app = new Koa()
        app.use(errorHandler)
        app.use(authMiddleware)
        app.use(route.routes())

        const server = await new Promise<http.Server>(resolve => {
            const s = app.listen(0, '127.0.0.1', () => resolve(s))
        })
        try {
            const addr = server.address() as { port: number }
            const base = `http://127.0.0.1:${addr.port}`

            for (const endpoint of ['/health', '/api/health']) {
                const res = await fetch(`${base}${endpoint}`)
                expect(res.status).toBe(200)
                expect(res.headers.get('cache-control')).toBe('no-store')
                const body = await res.json() as { status: string; uptime: number; timestamp: string }
                expect(body.status).toBe('ok')
                expect(typeof body.uptime).toBe('number')
                expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false)
            }

            setServerShuttingDown(true)
            const shuttingRes = await fetch(`${base}/health`)
            expect(shuttingRes.status).toBe(503)
            const shuttingBody = await shuttingRes.json() as { status: string }
            expect(shuttingBody.status).toBe('shutting_down')
        } finally {
            setServerShuttingDown(false)
            if (prevToken === undefined) delete process.env.MUSIC_SERVER_AUTH_TOKEN
            else process.env.MUSIC_SERVER_AUTH_TOKEN = prevToken
            await new Promise<void>(resolve => server.close(() => resolve()))
        }
    })
})
