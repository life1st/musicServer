import fsPromises from 'fs/promises'
import http from 'http'
import path from 'path'
import { performance } from 'perf_hooks'
import Koa from 'koa'
import Router from '@koa/router'

interface BenchResult {
    mode: 'baseline' | 'optimized';
    metaAndCover: {
        fileCount: number;
        totalMs: number;
        avgMs: number;
        readFileCalls: number;
        bytesRead: number;
    };
    embeddedLyric: {
        runs: number;
        totalMs: number;
        avgMs: number;
        bytesRead: number;
        readFileCalls: number;
    };
    nedb: {
        trackCount: number;
        albumCount: number;
        getMusic200Ms: number;
        getMusicByPath200Ms: number;
        getAlbum200Ms: number;
        searchAlbum50Ms: number;
        albumRegexProbe: { threw: boolean; error?: string; ms: number };
        libraryRegexProbe: { threw: boolean; error?: string; ms: number };
    };
    httpRange: {
        requests: number;
        concurrency: number;
        totalMs: number;
        reqPerSec: number;
        p50Ms: number;
        p95Ms: number;
        headStatus: number;
        hasEtag: boolean;
    };
    coverThemeColor: {
        runs: number;
        totalMs: number;
        avgMs: number;
        getImageDataCalls: number;
        canvasHeight: number;
        domAppendedCanvases: number;
        dominantRedChannel: number | null;
    };
    audioWave: {
        draw100FramesMs: number;
        lineToCallsPerFrame: number;
        activeRafAfter10Starts: number;
    };
    albumDedup: {
        albumCount: number;
        iterations: number;
        totalMs: number;
    };
}

const parseArg = (name: string): string => {
    const idx = process.argv.indexOf(name)
    if (idx < 0 || idx + 1 >= process.argv.length) {
        throw new Error(`Missing required argument: ${name}`)
    }
    return process.argv[idx + 1]
}

const round = (n: number): number => Number(n.toFixed(2))

const percentile = (sorted: number[], p: number): number => {
    if (sorted.length === 0) return 0
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
    return sorted[idx]
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

const main = async () => {
    const mode = parseArg('--mode') as 'baseline' | 'optimized'
    const targetDir = path.resolve(parseArg('--targetDir'))
    const fixtureDir = path.resolve(parseArg('--fixtureDir'))
    const configDir = path.resolve(parseArg('--configDir'))
    const musicFixtureDir = path.join(fixtureDir, 'music')
    const lyricFixturePath = path.join(fixtureDir, 'lyric-10mb.mp3')

    process.env.NODE_ENV = 'test'
    process.env.MUSIC_SERVER_CONFIG_DIR = configDir
    process.env.MUSIC_SERVER_MUSIC_DIR = musicFixtureDir

    const reqTarget = (relPath: string) => require(path.join(targetDir, relPath))

    // 1. Audio Meta + MD5 + Cover Extraction
    const { getMusicData } = reqTarget('src/utils/music')
    const { genCoverInfo } = reqTarget('src/utils/cover')
    const mp3Entries = (await fsPromises.readdir(musicFixtureDir))
        .filter(f => f.endsWith('.mp3'))
        .sort()
        .map(f => path.join(musicFixtureDir, f))

    const origReadFile = fsPromises.readFile.bind(fsPromises)
    let readFileCalls = 0
    let bytesRead = 0
    ;(fsPromises as any).readFile = async (...args: any[]) => {
        readFileCalls++
        const res = await origReadFile(...(args as [any, any]))
        if (Buffer.isBuffer(res)) {
            bytesRead += res.length
        } else if (typeof res === 'string') {
            bytesRead += Buffer.byteLength(res)
        }
        return res
    }

    const metaStart = performance.now()
    for (const filePath of mp3Entries) {
        if (mode === 'baseline') {
            const music = await getMusicData(filePath)
            await genCoverInfo({ music })
        } else {
            await getMusicData(filePath, { extractCover: true })
        }
    }
    const metaTotalMs = performance.now() - metaStart
    const metaResult = {
        fileCount: mp3Entries.length,
        totalMs: round(metaTotalMs),
        avgMs: round(metaTotalMs / Math.max(1, mp3Entries.length)),
        readFileCalls,
        bytesRead,
    }
    ;(fsPromises as any).readFile = origReadFile

    // 2. Embedded Lyric Extraction (10MB MP3 with ID3v2 USLT)
    const { extractEmbeddedLyric } = reqTarget('src/utils/lyrics/localSource')
    const origOpen = fsPromises.open.bind(fsPromises)
    let lyricReadFileCalls = 0
    let lyricBytesRead = 0
    ;(fsPromises as any).readFile = async (...args: any[]) => {
        lyricReadFileCalls++
        const res = await origReadFile(...(args as [any, any]))
        if (Buffer.isBuffer(res)) lyricBytesRead += res.length
        return res
    }
    ;(fsPromises as any).open = async (...args: any[]) => {
        const handle = await origOpen(...(args as [any, any]))
        const origHandleRead = handle.read.bind(handle)
        ;(handle as any).read = async (...readArgs: any[]) => {
            const result = await origHandleRead(...(readArgs as [any, any, any, any]))
            lyricBytesRead += result.bytesRead || 0
            return result
        }
        return handle
    }

    const lyricRuns = 10
    const lyricStat = await fsPromises.stat(lyricFixturePath)
    const lyricMusic = {
        id: 'bench-lyric',
        path: lyricFixturePath,
        title: 'Bench Lyric',
        artist: 'Tester',
        album: 'Bench',
        genre: 'Pop',
        size: lyricStat.size,
        extraInfo: {},
    }
    const lyricStart = performance.now()
    for (let i = 0; i < lyricRuns; i++) {
        await extractEmbeddedLyric(lyricMusic)
    }
    const lyricTotalMs = performance.now() - lyricStart
    const lyricResult = {
        runs: lyricRuns,
        totalMs: round(lyricTotalMs),
        avgMs: round(lyricTotalMs / lyricRuns),
        bytesRead: lyricBytesRead,
        readFileCalls: lyricReadFileCalls,
    }
    ;(fsPromises as any).readFile = origReadFile
    ;(fsPromises as any).open = origOpen

    // 3. NeDB Queries & Search (5,000 tracks + 500 albums)
    const { libraryModel } = reqTarget('src/model/libraryModel')
    const { albumModel } = reqTarget('src/model/albumModel')
    const { album: albumController } = reqTarget('src/controller/album')
    const { library: libraryController } = reqTarget('src/controller/library')
    await sleep(150)

    const albumCount = 500
    const trackCount = 5000
    const albumDocs = Array.from({ length: albumCount }, (_, i) => ({
        albumId: `alb-${i}`,
        name: `Bench Album ${i} ${i % 10 === 0 ? 'Symphony' : 'Collection'}`,
        artist: `Artist ${i % 50}`,
        year: '2024',
        musicIds: [`trk-${i * 10}`],
    }))
    const trackDocs = Array.from({ length: trackCount }, (_, i) => {
        const albIdx = Math.floor(i / 10)
        return {
            id: `trk-${i}`,
            path: path.join(musicFixtureDir, `dir-${i % 20}`, `track-${i}.mp3`),
            title: `Track Title ${i}`,
            artist: `Artist ${albIdx % 50}`,
            album: `Bench Album ${albIdx}`,
            genre: 'Pop',
            albumId: `alb-${albIdx}`,
            size: 1024,
            keyword: `track title ${i} artist ${albIdx % 50} bench album ${albIdx}`,
            extraInfo: {},
        }
    })

    // Access bulk insert helper for fast SQLite seeding
    if (typeof albumModel.bulkInsert === 'function' && typeof libraryModel.bulkInsert === 'function') {
        await albumModel.bulkInsert(albumDocs)
        await libraryModel.bulkInsert(trackDocs)
    } else {
        await (albumModel as any).db.insert(albumDocs)
        await (libraryModel as any).db.insert(trackDocs)
        await sleep(100)
    }

    const lookupIds = Array.from({ length: 200 }, (_, i) => `trk-${(i * 23) % trackCount}`)
    const lookupPaths = Array.from({ length: 200 }, (_, i) => trackDocs[(i * 23) % trackCount].path)
    const lookupAlbumIds = Array.from({ length: 200 }, (_, i) => `alb-${(i * 7) % albumCount}`)

    const t1 = performance.now()
    for (const id of lookupIds) {
        await libraryModel.getMusic(id)
    }
    const getMusic200Ms = round(performance.now() - t1)

    const t2 = performance.now()
    for (const p of lookupPaths) {
        await libraryModel.getMusicBy({ path: p })
    }
    const getMusicByPath200Ms = round(performance.now() - t2)

    const t3 = performance.now()
    for (const id of lookupAlbumIds) {
        await albumModel.getAlbum(id)
    }
    const getAlbum200Ms = round(performance.now() - t3)

    const searchQueries = Array.from({ length: 50 }, (_, i) => (i % 2 === 0 ? 'Symphony' : `Artist ${i % 20}`))
    const t4 = performance.now()
    for (const q of searchQueries) {
        if (mode === 'baseline') {
            const byName = await albumController.getAlbumList({ name: q, pageNum: 0 })
            const byArtist = await albumController.getAlbumList({ artist: q, pageNum: 0 })
            const combined = [...byName, ...byArtist]
            combined.filter((a: any, i: number) => combined.findIndex((b: any) => b.albumId === a.albumId) === i)
        } else {
            await albumController.searchAlbums(q, 0, 30)
        }
    }
    const searchAlbum50Ms = round(performance.now() - t4)

    const regexPayload = '[*(a+)+$'
    const probeAlbumStart = performance.now()
    let albumRegexProbe: { threw: boolean; error?: string; ms: number }
    try {
        if (mode === 'baseline') {
            await albumController.getAlbumList({ name: regexPayload, pageNum: 0 })
        } else {
            await albumController.searchAlbums(regexPayload, 0, 30)
        }
        albumRegexProbe = { threw: false, ms: round(performance.now() - probeAlbumStart) }
    } catch (err: any) {
        albumRegexProbe = { threw: true, error: err?.name || 'Error', ms: round(performance.now() - probeAlbumStart) }
    }

    const probeLibStart = performance.now()
    let libraryRegexProbe: { threw: boolean; error?: string; ms: number }
    try {
        const res = await libraryModel.getMusicBy({ keyword: regexPayload }, 0)
        libraryRegexProbe = { threw: false, ms: round(performance.now() - probeLibStart) }
        void res
    } catch (err: any) {
        libraryRegexProbe = { threw: true, error: err?.name || 'Error', ms: round(performance.now() - probeLibStart) }
    }
    void libraryController

    // 4. HTTP Audio Range Streaming (100 requests, concurrency 25)
    await libraryModel.updateMusic({
        id: 'bench-range-10mb',
        path: lyricFixturePath,
        title: 'Range Bench',
        artist: 'Tester',
        album: 'Bench',
        genre: 'Pop',
        size: lyricStat.size,
        extraInfo: {},
    })

    const { musicFileHandler } = reqTarget('src/routers/file')
    const app = new Koa()
    const router = new Router()
    router.get('/file/music/:id', musicFileHandler)
    router.head('/file/music/:id', musicFileHandler)
    app.use(router.routes())

    const server = await new Promise<http.Server>(resolve => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s))
    })

    let httpRangeResult: BenchResult['httpRange']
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

        httpRangeResult = {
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

    // 5. Frontend Cover Theme Color (600x600 image, 3 calls)
    const { getImgThemeColors } = reqTarget('src/static/utils/color')
    const origDoc = (global as any).document
    const origWin = (global as any).window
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

    ;(global as any).window = { devicePixelRatio: 1 }
    ;(global as any).document = {
        querySelector: () => null,
        createElement: () => makeMockCanvas(),
        body: {
            appendChild: () => {
                domAppendedCanvases++
            },
        },
    }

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
    const coverThemeColorResult = {
        runs: colorRuns,
        totalMs: round(colorTotalMs),
        avgMs: round(colorTotalMs / colorRuns),
        getImageDataCalls,
        canvasHeight: lastCanvasHeight,
        domAppendedCanvases,
        dominantRedChannel,
    }

    // 6. Frontend AudioWave (100 frames draw + 10 start() calls)
    const { AudioWave } = reqTarget('src/static/Components/AudioWave/AudioWave')
    const origRaf = (global as any).requestAnimationFrame
    const origCaf = (global as any).cancelAnimationFrame
    const activeRafs = new Set<number>()
    let nextRafId = 1
    let lineToCalls = 0

    ;(global as any).requestAnimationFrame = () => {
        const id = nextRafId++
        activeRafs.add(id)
        return id
    }
    ;(global as any).cancelAnimationFrame = (id: number) => {
        activeRafs.delete(id)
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
            close() { this.state = 'closed'; return Promise.resolve() }
        },
    }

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

    ;(global as any).document = origDoc
    ;(global as any).window = origWin
    ;(global as any).requestAnimationFrame = origRaf
    ;(global as any).cancelAnimationFrame = origCaf

    // 7. Frontend Albums Deduplication (2,000 albums with 20% duplicates x 20 iterations)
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
    const dedupTotalMs = round(performance.now() - dedupStart)

    const result: BenchResult = {
        mode,
        metaAndCover: metaResult,
        embeddedLyric: lyricResult,
        nedb: {
            trackCount,
            albumCount,
            getMusic200Ms,
            getMusicByPath200Ms,
            getAlbum200Ms,
            searchAlbum50Ms,
            albumRegexProbe,
            libraryRegexProbe,
        },
        httpRange: httpRangeResult,
        coverThemeColor: coverThemeColorResult,
        audioWave: {
            draw100FramesMs,
            lineToCallsPerFrame,
            activeRafAfter10Starts,
        },
        albumDedup: {
            albumCount: rawAlbums.length,
            iterations: dedupIterations,
            totalMs: dedupTotalMs,
        },
    }

    process.stdout.write(`\n__BENCH_JSON_START__\n${JSON.stringify(result)}\n__BENCH_JSON_END__\n`)
    process.exit(0)
}

main().catch(err => {
    console.error('[benchmarkWorker] failed:', err)
    process.exit(1)
})
