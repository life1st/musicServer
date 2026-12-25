import fsPromises from 'fs/promises'
import path from 'path'
import { performance } from 'perf_hooks'
import { round, type BenchContext, type BenchResult } from './helpers'

export async function runAudioBench(ctx: BenchContext): Promise<{
    metaAndCover: BenchResult['metaAndCover'];
    embeddedLyric: BenchResult['embeddedLyric'];
    lyricStatSize: number;
}> {
    const { mode, musicFixtureDir, lyricFixturePath, reqTarget } = ctx

    // 1. Audio Meta + MD5 + Cover Extraction
    const { getMusicData } = reqTarget('src/utils/music')
    const { genCoverInfo } = reqTarget('src/utils/cover')
    const mp3Entries = (await fsPromises.readdir(musicFixtureDir))
        .filter(f => f.endsWith('.mp3'))
        .sort()
        .map(f => path.join(musicFixtureDir, f))

    const origReadFile = fsPromises.readFile.bind(fsPromises)
    const origOpen = fsPromises.open.bind(fsPromises)
    let readFileCalls = 0
    let bytesRead = 0
    let metaResult: BenchResult['metaAndCover']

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

    try {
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
        metaResult = {
            fileCount: mp3Entries.length,
            totalMs: round(metaTotalMs),
            avgMs: round(metaTotalMs / Math.max(1, mp3Entries.length)),
            readFileCalls,
            bytesRead,
        }
    } finally {
        ;(fsPromises as any).readFile = origReadFile
    }

    // 2. Embedded Lyric Extraction (10MB MP3 with ID3v2 USLT)
    const { extractEmbeddedLyric } = reqTarget('src/utils/lyrics/localSource')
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

    let lyricResult: BenchResult['embeddedLyric']
    try {
        const lyricStart = performance.now()
        for (let i = 0; i < lyricRuns; i++) {
            await extractEmbeddedLyric(lyricMusic)
        }
        const lyricTotalMs = performance.now() - lyricStart
        lyricResult = {
            runs: lyricRuns,
            totalMs: round(lyricTotalMs),
            avgMs: round(lyricTotalMs / lyricRuns),
            bytesRead: lyricBytesRead,
            readFileCalls: lyricReadFileCalls,
        }
    } finally {
        ;(fsPromises as any).readFile = origReadFile
        ;(fsPromises as any).open = origOpen
    }

    return {
        metaAndCover: metaResult,
        embeddedLyric: lyricResult,
        lyricStatSize: lyricStat.size,
    }
}
