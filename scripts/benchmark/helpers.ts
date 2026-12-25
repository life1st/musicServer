export type BenchMode = 'baseline' | 'optimized'

export interface BenchResult {
    mode: BenchMode;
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

export interface BenchContext {
    mode: BenchMode;
    targetDir: string;
    fixtureDir: string;
    configDir: string;
    musicFixtureDir: string;
    lyricFixturePath: string;
    reqTarget: (relPath: string) => any;
}

export const parseArg = (name: string): string => {
    const idx = process.argv.indexOf(name)
    if (idx < 0 || idx + 1 >= process.argv.length) {
        throw new Error(`Missing required argument: ${name}`)
    }
    return process.argv[idx + 1]
}

export const round = (n: number): number => Number(n.toFixed(2))

export const percentile = (sorted: number[], p: number): number => {
    if (sorted.length === 0) return 0
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))
    return sorted[idx]
}

export const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))
