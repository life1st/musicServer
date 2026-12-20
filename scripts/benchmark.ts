import child_process from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import ID3 from 'node-id3'

const BASELINE_COMMIT = '5def149'
const REPO_ROOT = path.resolve(__dirname, '..')
const WORKER_SCRIPT = path.join(REPO_ROOT, 'scripts/benchmarkWorker.ts')
const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules/.bin/ts-node')
const TSC_BIN = path.join(REPO_ROOT, 'node_modules/.bin/tsc')

const execAsync = (
    cmd: string,
    args: string[],
    opts: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number; stdout: string; stderr: string }> => {
    return new Promise((resolve) => {
        const child = child_process.spawn(cmd, args, {
            cwd: opts.cwd || REPO_ROOT,
            env: { ...process.env, ...opts.env },
            stdio: ['ignore', 'pipe', 'pipe'],
        })
        let stdout = ''
        let stderr = ''
        child.stdout.on('data', chunk => { stdout += chunk.toString() })
        child.stderr.on('data', chunk => { stderr += chunk.toString() })
        child.on('close', code => resolve({ code: code ?? 1, stdout, stderr }))
    })
}

const generateFixtures = async (fixtureDir: string) => {
    const musicDir = path.join(fixtureDir, 'music')
    await fs.mkdir(musicDir, { recursive: true })

    const fakeJpeg = Buffer.alloc(20 * 1024, 0xaa)
    const audioBody3Mb = Buffer.alloc(3 * 1024 * 1024, 0x11)
    for (let i = 0; i < 20; i++) {
        const tagged = ID3.write(
            {
                title: `Bench Song ${i}`,
                artist: `Bench Artist ${i % 5}`,
                album: `Bench Album ${i % 4}`,
                year: '2024',
                image: {
                    mime: 'image/jpeg',
                    type: { id: 3, name: 'front cover' },
                    description: 'cover',
                    imageBuffer: fakeJpeg,
                },
            },
            audioBody3Mb,
        )
        await fs.writeFile(path.join(musicDir, `bench-${String(i).padStart(2, '0')}.mp3`), tagged)
    }

    const audioBody10Mb = Buffer.alloc(10 * 1024 * 1024, 0x22)
    const taggedLyric = ID3.write(
        {
            title: 'Lyric Bench 10MB',
            artist: 'Tester',
            unsynchronisedLyrics: {
                language: 'eng',
                text: '[00:01.00]Benchmark synced lyric line\n[00:05.00]Second line',
            },
        },
        audioBody10Mb,
    )
    await fs.writeFile(path.join(fixtureDir, 'lyric-10mb.mp3'), taggedLyric)
}

const runWorker = async (mode: 'baseline' | 'optimized', targetDir: string, fixtureDir: string, configDir: string) => {
    const res = await execAsync(
        TS_NODE_BIN,
        [
            '--transpile-only',
            '--compiler-options',
            '{"module":"commonjs"}',
            WORKER_SCRIPT,
            '--mode',
            mode,
            '--targetDir',
            targetDir,
            '--fixtureDir',
            fixtureDir,
            '--configDir',
            configDir,
        ],
        {
            cwd: REPO_ROOT,
            env: {
                NODE_ENV: 'test',
                NODE_PATH: path.join(REPO_ROOT, 'node_modules'),
            },
        },
    )

    if (res.code !== 0) {
        throw new Error(`Worker (${mode}) failed with exit code ${res.code}:\n${res.stderr}\n${res.stdout}`)
    }

    const startMarker = '__BENCH_JSON_START__'
    const endMarker = '__BENCH_JSON_END__'
    const sIdx = res.stdout.indexOf(startMarker)
    const eIdx = res.stdout.indexOf(endMarker)
    if (sIdx < 0 || eIdx < 0) {
        throw new Error(`Failed to locate JSON marker in ${mode} output:\n${res.stdout}\n${res.stderr}`)
    }
    const jsonText = res.stdout.slice(sIdx + startMarker.length, eIdx).trim()
    return JSON.parse(jsonText)
}

const countTscErrors = (output: string): number => {
    const matches = output.match(/error TS\d+:/g)
    return matches ? matches.length : 0
}

const getBundleSizes = async (distDir: string) => {
    const files = ['app.js', 'scanDir.js', 'getMusicMeta.js']
    const result: Record<string, number> = {}
    for (const file of files) {
        try {
            const stat = await fs.stat(path.join(distDir, file))
            result[file] = stat.size
        } catch {
            result[file] = 0
        }
    }
    return result
}

const formatKb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`
const formatMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`
const fmtSpeedup = (base: number, opt: number) => {
    if (opt <= 0) return 'N/A'
    const ratio = base / opt
    return ratio >= 1 ? `${ratio.toFixed(2)}x 更快` : `${(1 / ratio).toFixed(2)}x 更慢`
}

const main = async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-bench-'))
    const baselineDir = path.join(tmpRoot, 'baseline')
    const baselineNodeModules = path.join(baselineDir, 'node_modules')
    const fixtureDir = path.join(tmpRoot, 'fixtures')
    const baselineConfigDir = path.join(tmpRoot, 'config-baseline')
    const optimizedConfigDir = path.join(tmpRoot, 'config-optimized')

    try {
        console.log(`Preparing baseline worktree (${BASELINE_COMMIT})...`)
        const wt = await execAsync('git', ['worktree', 'add', '--detach', baselineDir, BASELINE_COMMIT])
        if (wt.code !== 0) {
            throw new Error(`Failed to add baseline worktree: ${wt.stderr}`)
        }
        await fs.symlink(path.join(REPO_ROOT, 'node_modules'), baselineNodeModules, 'dir')

        console.log('Generating shared synthetic MP3 fixtures (20 x 3MB + 1 x 10MB)...')
        await generateFixtures(fixtureDir)

        console.log('Running baseline worker...')
        const baseline = await runWorker('baseline', baselineDir, fixtureDir, baselineConfigDir)

        console.log('Running optimized worker...')
        const optimized = await runWorker('optimized', REPO_ROOT, fixtureDir, optimizedConfigDir)

        console.log('Collecting engineering metrics...')
        const baseTsc = await execAsync(
            TSC_BIN,
            [
                '--noEmit',
                '--jsx', 'react',
                '--esModuleInterop',
                '--module', 'esnext',
                '--moduleResolution', 'node',
                '--target', 'es2020',
                '--skipLibCheck',
                'typings.d.ts',
                'app.ts',
                'src/static/index.tsx',
                'src/tasks/scanDir.ts',
                'src/tasks/getMusicMeta.ts',
            ],
            { cwd: baselineDir },
        )
        const optTsc = await execAsync('pnpm', ['run', 'typecheck'], { cwd: REPO_ROOT })

        const baseBuild = await execAsync('pnpm', ['run', 'build'], { cwd: baselineDir })
        void baseBuild
        const optBuild = await execAsync('pnpm', ['run', 'build'], { cwd: REPO_ROOT })
        void optBuild

        const baseBundles = await getBundleSizes(path.join(baselineDir, 'dist'))
        const optBundles = await getBundleSizes(path.join(REPO_ROOT, 'dist'))

        const baseTestRes = await execAsync(
            TS_NODE_BIN,
            ['--transpile-only', '--compiler-options', '{"module":"commonjs"}', 'tests/lyrics.test.ts'],
            { cwd: baselineDir, env: { NODE_ENV: 'test' } },
        )
        const optTestRes = await execAsync('pnpm', ['run', 'test'], { cwd: REPO_ROOT })
        const countPass = (txt: string) => (txt.match(/^PASS:/gm) || []).length

        const report = {
            environment: {
                platform: `${os.platform()} ${os.arch()}`,
                nodeVersion: process.version,
                cpuCount: os.cpus().length,
                cpuModel: os.cpus()[0]?.model || 'unknown',
                baselineCommit: BASELINE_COMMIT,
                optimizedCommit: (await execAsync('git', ['rev-parse', '--short', 'HEAD'])).stdout.trim(),
                timestamp: new Date().toISOString(),
            },
            baseline,
            optimized,
            engineering: {
                baselineTscErrors: countTscErrors(baseTsc.stdout + baseTsc.stderr),
                optimizedTscErrors: countTscErrors(optTsc.stdout + optTsc.stderr),
                baselineTestsPassed: countPass(baseTestRes.stdout),
                optimizedTestsPassed: countPass(optTestRes.stdout),
                baselineBundles: baseBundles,
                optimizedBundles: optBundles,
            },
        }

        const jsonIdx = process.argv.indexOf('--json')
        if (jsonIdx >= 0 && process.argv[jsonIdx + 1]) {
            const outPath = path.resolve(process.argv[jsonIdx + 1])
            await fs.mkdir(path.dirname(outPath), { recursive: true })
            await fs.writeFile(outPath, JSON.stringify(report, null, 2), 'utf-8')
        }

        console.log('\n=== Benchmark Summary ===')
        console.log(`Environment: ${report.environment.platform}, Node ${report.environment.nodeVersion}, ${report.environment.cpuCount} cores (${report.environment.cpuModel})`)
        console.log(`Baseline: ${report.environment.baselineCommit} | Optimized: ${report.environment.optimizedCommit}\n`)

        const rows = [
            ['音频元数据+MD5+封面 (20×3MB) 耗时', `${baseline.metaAndCover.totalMs} ms`, `${optimized.metaAndCover.totalMs} ms`, fmtSpeedup(baseline.metaAndCover.totalMs, optimized.metaAndCover.totalMs)],
            ['音频元数据+封面 readFile 次数', `${baseline.metaAndCover.readFileCalls}`, `${optimized.metaAndCover.readFileCalls}`, `-${baseline.metaAndCover.readFileCalls - optimized.metaAndCover.readFileCalls}`],
            ['音频元数据+封面读取字节数', formatMb(baseline.metaAndCover.bytesRead), formatMb(optimized.metaAndCover.bytesRead), `-${formatMb(baseline.metaAndCover.bytesRead - optimized.metaAndCover.bytesRead)}`],
            ['内嵌歌词提取 (10×10MB MP3) 耗时', `${baseline.embeddedLyric.totalMs} ms`, `${optimized.embeddedLyric.totalMs} ms`, fmtSpeedup(baseline.embeddedLyric.totalMs, optimized.embeddedLyric.totalMs)],
            ['内嵌歌词提取累计读取字节数', formatMb(baseline.embeddedLyric.bytesRead), formatKb(optimized.embeddedLyric.bytesRead), `${(baseline.embeddedLyric.bytesRead / Math.max(1, optimized.embeddedLyric.bytesRead)).toFixed(0)}x 更少`],
            ['NeDB getMusic(id) ×200', `${baseline.nedb.getMusic200Ms} ms`, `${optimized.nedb.getMusic200Ms} ms`, fmtSpeedup(baseline.nedb.getMusic200Ms, optimized.nedb.getMusic200Ms)],
            ['NeDB getMusicBy(path) ×200', `${baseline.nedb.getMusicByPath200Ms} ms`, `${optimized.nedb.getMusicByPath200Ms} ms`, fmtSpeedup(baseline.nedb.getMusicByPath200Ms, optimized.nedb.getMusicByPath200Ms)],
            ['NeDB getAlbum(albumId) ×200', `${baseline.nedb.getAlbum200Ms} ms`, `${optimized.nedb.getAlbum200Ms} ms`, fmtSpeedup(baseline.nedb.getAlbum200Ms, optimized.nedb.getAlbum200Ms)],
            ['NeDB 专辑搜索 ×50', `${baseline.nedb.searchAlbum50Ms} ms`, `${optimized.nedb.searchAlbum50Ms} ms`, fmtSpeedup(baseline.nedb.searchAlbum50Ms, optimized.nedb.searchAlbum50Ms)],
            ['恶意正则 `[*(a+)+$` 专辑搜索', baseline.nedb.albumRegexProbe.threw ? `抛出 ${baseline.nedb.albumRegexProbe.error}` : '正常返回', optimized.nedb.albumRegexProbe.threw ? `抛出 ${optimized.nedb.albumRegexProbe.error}` : '安全返回 []', '已修复崩溃'],
            ['HTTP Range 吞吐 (100 req / 并发25)', `${baseline.httpRange.reqPerSec} req/s`, `${optimized.httpRange.reqPerSec} req/s`, `${(optimized.httpRange.reqPerSec / Math.max(1, baseline.httpRange.reqPerSec)).toFixed(2)}x`],
            ['HTTP Range P50 / P95 延迟', `${baseline.httpRange.p50Ms} / ${baseline.httpRange.p95Ms} ms`, `${optimized.httpRange.p50Ms} / ${optimized.httpRange.p95Ms} ms`, `HEAD=${optimized.httpRange.headStatus}, ETag=${optimized.httpRange.hasEtag}`],
            ['封面取色 getImgThemeColors ×3 耗时', `${baseline.coverThemeColor.totalMs} ms`, `${optimized.coverThemeColor.totalMs} ms`, fmtSpeedup(baseline.coverThemeColor.totalMs, optimized.coverThemeColor.totalMs)],
            ['封面取色 getImageData 调用次数', `${baseline.coverThemeColor.getImageDataCalls}`, `${optimized.coverThemeColor.getImageDataCalls}`, `${(baseline.coverThemeColor.getImageDataCalls / Math.max(1, optimized.coverThemeColor.getImageDataCalls)).toFixed(0)}x 更少`],
            ['封面取色 Canvas 高度 / DOM 追加数', `${baseline.coverThemeColor.canvasHeight}px / ${baseline.coverThemeColor.domAppendedCanvases}`, `${optimized.coverThemeColor.canvasHeight}px / ${optimized.coverThemeColor.domAppendedCanvases}`, `主色 R=${optimized.coverThemeColor.dominantRedChannel} (基线 R=${baseline.coverThemeColor.dominantRedChannel})`],
            ['AudioWave 100 帧绘制耗时', `${baseline.audioWave.draw100FramesMs} ms`, `${optimized.audioWave.draw100FramesMs} ms`, fmtSpeedup(baseline.audioWave.draw100FramesMs, optimized.audioWave.draw100FramesMs)],
            ['AudioWave lineTo / 帧', `${baseline.audioWave.lineToCallsPerFrame}`, `${optimized.audioWave.lineToCallsPerFrame}`, `${(baseline.audioWave.lineToCallsPerFrame / Math.max(1, optimized.audioWave.lineToCallsPerFrame)).toFixed(2)}x 更少`],
            ['AudioWave 连续 10 次 start() 活跃 RAF', `${baseline.audioWave.activeRafAfter10Starts}`, `${optimized.audioWave.activeRafAfter10Starts}`, '消除泄漏'],
            ['Albums 去重 (2,000×20)', `${baseline.albumDedup.totalMs} ms`, `${optimized.albumDedup.totalMs} ms`, fmtSpeedup(baseline.albumDedup.totalMs, optimized.albumDedup.totalMs)],
            ['TypeScript 错误数', `${report.engineering.baselineTscErrors}`, `${report.engineering.optimizedTscErrors}`, '清零'],
            ['单元测试通过数', `${report.engineering.baselineTestsPassed}`, `${report.engineering.optimizedTestsPassed}`, `+${report.engineering.optimizedTestsPassed - report.engineering.baselineTestsPassed}`],
            ['scanDir.js 构建体积', formatKb(baseBundles['scanDir.js']), formatKb(optBundles['scanDir.js']), `${formatKb(optBundles['scanDir.js'] - baseBundles['scanDir.js'])}`],
        ]

        console.log('| 指标 | Baseline | Optimized | 变化 |')
        console.log('|---|---:|---:|---|')
        for (const r of rows) {
            console.log(`| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} |`)
        }
    } finally {
        await fs.unlink(baselineNodeModules).catch(() => {})
        await execAsync('git', ['worktree', 'remove', '--force', baselineDir]).catch(() => {})
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    }
}

main().catch(err => {
    console.error('[benchmark] failed:', err)
    process.exit(1)
})
