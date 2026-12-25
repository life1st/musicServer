import http from 'http'
import { performance } from 'perf_hooks'
import Koa from 'koa'
import Router from '@koa/router'
import { percentile, round, type BenchContext, type BenchMode, type BenchResult } from './helpers'

export async function runHttpRangeBench(
    ctx: BenchContext,
    libraryModel: any,
    lyricStatSize: number
): Promise<BenchResult['httpRange']> {
    await libraryModel.updateMusic({
        id: 'bench-range-10mb',
        path: ctx.lyricFixturePath,
        title: 'Range Bench',
        artist: 'Tester',
        album: 'Bench',
        genre: 'Pop',
        size: lyricStatSize,
        extraInfo: {},
    })

    const { musicFileHandler } = ctx.reqTarget('src/routers/file')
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
        const url = `http://127.0.0.1:${addr.port}/file/music/bench-range-10mb`

        const headRes = await fetch(url, { method: 'HEAD' })
        const headStatus = headRes.status
        const hasEtag = Boolean(headRes.headers.get('etag'))

        const totalReqs = 100
        const concurrency = 25
        const latencies: number[] = []
        let nextIdx = 0

        const httpStart = performance.now()
        await Promise.all(
            Array.from({ length: concurrency }, async () => {
                while (true) {
                    const idx = nextIdx++
                    if (idx >= totalReqs) break
                    const reqStart = performance.now()
                    const resp = await fetch(url, { headers: { Range: 'bytes=0-65535' } })
                    await resp.arrayBuffer()
                    latencies.push(performance.now() - reqStart)
                }
            })
        )
        const httpTotalMs = performance.now() - httpStart
        latencies.sort((a, b) => a - b)

        return {
            requests: totalReqs,
            concurrency,
            totalMs: round(httpTotalMs),
            reqPerSec: round((totalReqs / Math.max(1, httpTotalMs)) * 1000),
            p50Ms: round(percentile(latencies, 50)),
            p95Ms: round(percentile(latencies, 95)),
            headStatus,
            hasEtag,
        }
    } finally {
        await new Promise<void>(resolve => server.close(() => resolve()))
    }
}

export function runCoverThemeColorBench(ctx: BenchContext): BenchResult['coverThemeColor'] {
    const { getImgThemeColors } = ctx.reqTarget('src/static/utils/color')
    const g = global as any
    const origDoc = g.document
    const origWin = g.window
    let getImageDataCalls = 0
    let domAppendedCanvases = 0
    let lastCanvasHeight = 0

    const makeMockCanvas = () => {
        const canvas: any = {
            width: 0,
            height: 0,
            className: '',
            style: { cssText: '' },
            getContext: () => ({
                clearRect: () => {},
                drawImage: () => {
                    lastCanvasHeight = canvas.height
                },
                getImageData: (x: number, y: number, w: number, h: number) => {
                    getImageDataCalls++
                    const data = new Uint8ClampedArray(w * h * 4)
                    for (let i = 0; i < w * h; i++) {
                        const pxIndex = (w === 1 && h === 1) ? (x * 100 + y) : i
                        const isBlue = pxIndex < 5
                        data[i * 4] = isBlue ? 30 : 200
                        data[i * 4 + 1] = 30
                        data[i * 4 + 2] = isBlue ? 200 : 30
                        data[i * 4 + 3] = 255
                    }
                    return { data }
                },
            }),
        }
        return canvas
    }

    g.window = { devicePixelRatio: 1 }
    g.document = {
        querySelector: () => null,
        createElement: () => makeMockCanvas(),
        body: {
            appendChild: () => {
                domAppendedCanvases++
            },
        },
    }

    try {
        let dominantRedChannel: number | null = null
        const colorRuns = 3
        const colorStart = performance.now()
        for (let i = 0; i < colorRuns; i++) {
            const colors = getImgThemeColors({ width: 600, height: 600, naturalWidth: 600, naturalHeight: 600 })
            if (i === colorRuns - 1 && colors?.length > 0) {
                dominantRedChannel = Number(colors[0][0])
            }
        }
        const colorTotalMs = performance.now() - colorStart
        return {
            runs: colorRuns,
            totalMs: round(colorTotalMs),
            avgMs: round(colorTotalMs / colorRuns),
            getImageDataCalls,
            canvasHeight: lastCanvasHeight,
            domAppendedCanvases,
            dominantRedChannel,
        }
    } finally {
        g.document = origDoc
        g.window = origWin
    }
}

export function runAudioWaveBench(ctx: BenchContext): BenchResult['audioWave'] {
    const { AudioWave } = ctx.reqTarget('src/static/Components/AudioWave/AudioWave')
    const g = global as any
    const origWin = g.window
    const origRaf = g.requestAnimationFrame
    const origCaf = g.cancelAnimationFrame
    const activeRafs = new Set<number>()
    let nextRafId = 1
    let lineToCalls = 0

    g.requestAnimationFrame = () => {
        const id = nextRafId++
        activeRafs.add(id)
        return id
    }
    g.cancelAnimationFrame = (id: number) => {
        activeRafs.delete(id)
    }
    g.window = {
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
            close() { this.state = 'closed'; return Promise.resolve() }
        },
    }

    try {
        const waveMockCtx = {
            fillStyle: '',
            clearRect: () => {},
            beginPath: () => {},
            moveTo: () => {},
            lineTo: () => { lineToCalls++ },
            fill: () => {},
        }
        const waveMockCanvas = {
            offsetWidth: 400,
            offsetHeight: 600,
            width: 0,
            height: 0,
            getContext: () => waveMockCtx,
        }
        const wave = new AudioWave(waveMockCanvas, {})
        const freqData = new Uint8Array(512).fill(120)

        const waveStart = performance.now()
        for (let i = 0; i < 100; i++) {
            wave.draw(freqData)
        }
        const draw100FramesMs = round(performance.now() - waveStart)
        const lineToCallsPerFrame = Math.round(lineToCalls / 100)

        for (let i = 0; i < 10; i++) {
            wave.start()
        }
        const activeRafAfter10Starts = activeRafs.size
        if (typeof wave.destroy === 'function') {
            wave.destroy()
        }

        return {
            draw100FramesMs,
            lineToCallsPerFrame,
            activeRafAfter10Starts,
        }
    } finally {
        g.window = origWin
        g.requestAnimationFrame = origRaf
        g.cancelAnimationFrame = origCaf
    }
}

export function runAlbumDedupBench(mode: BenchMode): BenchResult['albumDedup'] {
    const rawAlbums = Array.from({ length: 2000 }, (_, i) => ({
        albumId: `alb-${i < 1600 ? i : i - 1600}`,
        name: `Album ${i}`,
    }))
    const dedupIterations = 20
    const dedupStart = performance.now()
    for (let iter = 0; iter < dedupIterations; iter++) {
        if (mode === 'baseline') {
            const sameAlbumCheck = (acc: any[], a: any) => (acc.some(al => al.albumId === a.albumId) ? acc : acc.concat(a))
            rawAlbums.reduce(sameAlbumCheck, [])
        } else {
            const seen = new Set<string>()
            const result: typeof rawAlbums = []
            for (const item of rawAlbums) {
                if (!seen.has(item.albumId)) {
                    seen.add(item.albumId)
                    result.push(item)
                }
            }
        }
    }
    return {
        albumCount: rawAlbums.length,
        iterations: dedupIterations,
        totalMs: round(performance.now() - dedupStart),
    }
}
