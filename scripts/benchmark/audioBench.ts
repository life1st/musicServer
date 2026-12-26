import fsPromises from 'fs/promises'
import path from 'path'
import { performance } from 'perf_hooks'
import { round, type BenchContext, type BenchResult } from './helpers'

async function benchMetaAndCoverExtraction(
    ctx: BenchContext,
    origReadFile: typeof fsPromises.readFile,
): Promise<BenchResult['metaAndCover']> {
    const { mode, musicFixtureDir, reqTarget } = ctx
    const { getMusicData } = reqTarget('src/utils/music')
    const { genCoverInfo } = reqTarget('src/utils/cover')
    const mp3Entries = (await fsPromises.readdir(musicFixtureDir))
        .filter(f => f.endsWith('.mp3'))
        .sort()
        .map(f => path.join(musicFixtureDir, f))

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
        return {
            fileCount: mp3Entries.length,
            totalMs: round(metaTotalMs),
            avgMs: round(metaTotalMs / Math.max(1, mp3Entries.length)),
            readFileCalls,
            bytesRead,
        }
    } finally {
        ;(fsPromises as any).readFile = origReadFile
    }
}

async function benchEmbeddedLyricExtraction(
    ctx: BenchContext,
    origReadFile: typeof fsPromises.readFile,
    origOpen: typeof fsPromises.open,
): Promise<{ embeddedLyric: BenchResult['embeddedLyric']; lyricStatSize: number }> {
    const { lyricFixturePath, reqTarget } = ctx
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

    try {
        const lyricStart = performance.now()
        for (let i = 0; i < lyricRuns; i++) {
            await extractEmbeddedLyric(lyricMusic)
        }
        const lyricTotalMs = performance.now() - lyricStart
        return {
            embeddedLyric: {
                runs: lyricRuns,
                totalMs: round(lyricTotalMs),
                avgMs: round(lyricTotalMs / lyricRuns),
                bytesRead: lyricBytesRead,
                readFileCalls: lyricReadFileCalls,
            },
            lyricStatSize: lyricStat.size,
        }
    } finally {
        ;(fsPromises as any).readFile = origReadFile
        ;(fsPromises as any).open = origOpen
    }
}

export async function runAudioBench(ctx: BenchContext): Promise<{
    metaAndCover: BenchResult['metaAndCover'];
    embeddedLyric: BenchResult['embeddedLyric'];
    lyricStatSize: number;
}> {
    const origReadFile = fsPromises.readFile.bind(fsPromises)
    const origOpen = fsPromises.open.bind(fsPromises)

    const metaAndCover = await benchMetaAndCoverExtraction(ctx, origReadFile)
    const { embeddedLyric, lyricStatSize } = await benchEmbeddedLyricExtraction(ctx, origReadFile, origOpen)

    return {
        metaAndCover,
        embeddedLyric,
        lyricStatSize,
    }
}
