import path from 'path'
import { parseArg, type BenchContext, type BenchMode, type BenchResult } from './benchmark/helpers'
import { runAudioBench } from './benchmark/audioBench'
import { runDbBench } from './benchmark/dbBench'
import {
    runAlbumDedupBench,
    runAudioWaveBench,
    runCoverThemeColorBench,
    runHttpRangeBench,
} from './benchmark/httpAndFeBench'

const main = async () => {
    const mode = parseArg('--mode') as BenchMode
    const targetDir = path.resolve(parseArg('--targetDir'))
    const fixtureDir = path.resolve(parseArg('--fixtureDir'))
    const configDir = path.resolve(parseArg('--configDir'))
    const musicFixtureDir = path.join(fixtureDir, 'music')
    const lyricFixturePath = path.join(fixtureDir, 'lyric-10mb.mp3')

    process.env.NODE_ENV = 'test'
    process.env.MUSIC_SERVER_CONFIG_DIR = configDir
    process.env.MUSIC_SERVER_MUSIC_DIR = musicFixtureDir

    const ctx: BenchContext = {
        mode,
        targetDir,
        fixtureDir,
        configDir,
        musicFixtureDir,
        lyricFixturePath,
        reqTarget: (relPath: string) => require(path.join(targetDir, relPath)),
    }

    const { metaAndCover, embeddedLyric, lyricStatSize } = await runAudioBench(ctx)
    const { nedb, libraryModel } = await runDbBench(ctx)
    const httpRange = await runHttpRangeBench(ctx, libraryModel, lyricStatSize)
    const coverThemeColor = runCoverThemeColorBench(ctx)
    const audioWave = runAudioWaveBench(ctx)
    const albumDedup = runAlbumDedupBench(mode)

    const result: BenchResult = {
        mode,
        metaAndCover,
        embeddedLyric,
        nedb,
        httpRange,
        coverThemeColor,
        audioWave,
        albumDedup,
    }

    process.stdout.write(`\n__BENCH_JSON_START__\n${JSON.stringify(result)}\n__BENCH_JSON_END__\n`)
    process.exit(0)
}

main().catch(err => {
    console.error('[benchmarkWorker] failed:', err)
    process.exit(1)
})
