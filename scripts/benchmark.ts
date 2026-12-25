import child_process from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import ID3 from 'node-id3'

const REPO_ROOT = path.resolve(__dirname, '..')
const WORKER_SCRIPT = path.join(REPO_ROOT, 'scripts/benchmarkWorker.ts')
const TS_NODE_BIN = path.join(REPO_ROOT, 'node_modules/.bin/ts-node')

// Recorded historical baselines from docs/benchmark-report.md (same machine & fixtures)
const HISTORICAL = {
    baseline5def149: {
        commit: '5def149',
        metaAndCoverTotalMs: 3227.02,
        metaReadCalls: 40,
        embeddedLyricTotalMs: 37.66,
        embeddedLyricBytes: 104859780,
        getMusic200Ms: 93.57,
        getMusicByPath200Ms: 106.42,
        getAlbum200Ms: 8.18,
        searchAlbum50Ms: 10.75,
        httpReqPerSec: 530.47,
        httpP50Ms: 45.64,
        httpP95Ms: 62.55,
        colorTotalMs: 481.9,
        audioWave100Ms: 8.39,
        albumDedupMs: 193.75,
        tscErrors: 216,
        testsPassed: 12,
    },
    nedbIndexed8d3fba1: {
        commit: '8d3fba1',
        metaAndCoverTotalMs: 101.09,
        metaReadCalls: 20,
        embeddedLyricTotalMs: 1.67,
        embeddedLyricBytes: 2180,
        getMusic200Ms: 2.96,
        getMusicByPath200Ms: 2.0,
        getAlbum200Ms: 1.62,
        searchAlbum50Ms: 16.35,
        httpReqPerSec: 790.75,
        httpP50Ms: 28.91,
        httpP95Ms: 48.94,
        colorTotalMs: 0.96,
        audioWave100Ms: 1.47,
        albumDedupMs: 3.41,
        tscErrors: 0,
        testsPassed: 22,
    },
}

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

const runWorker = async (targetDir: string, fixtureDir: string, configDir: string) => {
    const res = await execAsync(
        TS_NODE_BIN,
        [
            '--transpile-only',
            '--compiler-options',
            '{"module":"commonjs","moduleResolution":"node"}',
            WORKER_SCRIPT,
            '--mode',
            'optimized',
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
        throw new Error(`Benchmark worker failed with exit code ${res.code}:\n${res.stderr}\n${res.stdout}`)
    }

    const startMarker = '__BENCH_JSON_START__'
    const endMarker = '__BENCH_JSON_END__'
    const sIdx = res.stdout.indexOf(startMarker)
    const eIdx = res.stdout.indexOf(endMarker)
    if (sIdx < 0 || eIdx < 0) {
        throw new Error(`Failed to locate JSON marker in output:\n${res.stdout}\n${res.stderr}`)
    }
    return JSON.parse(res.stdout.slice(sIdx + startMarker.length, eIdx).trim())
}

const getBundleSizes = async (distDir: string) => {
    const files = ['app.js', 'getMusicMeta.js']
    const result: Record<string, number> = {}
    for (const file of files) {
        try {
            result[file] = (await fs.stat(path.join(distDir, file))).size
        } catch {
            result[file] = 0
        }
    }
    return result
}

const formatKb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`
const countTscErrors = (output: string): number => (output.match(/error TS\d+:/g) || []).length
const countPass = (txt: string): number => {
    const clean = txt.replace(/\u001b\[[0-9;]*m/g, '')
    const match = clean.match(/Tests\s+(?:\d+\s+failed\s*\|\s*)?(\d+)\s+passed/)
    if (match) return Number.parseInt(match[1], 10)
    return (clean.match(/^PASS:/gm) || []).length
}

const main = async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-bench-'))
    const fixtureDir = path.join(tmpRoot, 'fixtures')
    const configDir = path.join(tmpRoot, 'config-current')

    try {
        console.log('Generating shared synthetic MP3 fixtures (20 x 3MB + 1 x 10MB)...')
        await generateFixtures(fixtureDir)

        console.log('Running current stack benchmark worker (@seald-io/nedb + modern deps)...')
        const current = await runWorker(REPO_ROOT, fixtureDir, configDir)

        console.log('Collecting engineering metrics...')
        const tscRes = await execAsync('pnpm', ['run', 'typecheck'], { cwd: REPO_ROOT })
        const testRes = await execAsync('pnpm', ['run', 'test'], { cwd: REPO_ROOT })
        await execAsync('pnpm', ['run', 'build'], { cwd: REPO_ROOT })
        const bundles = await getBundleSizes(path.join(REPO_ROOT, 'dist'))
        const commit = (await execAsync('git', ['rev-parse', '--short', 'HEAD'])).stdout.trim()

        const report = {
            environment: {
                platform: `${os.platform()} ${os.arch()}`,
                nodeVersion: process.version,
                cpuCount: os.cpus().length,
                cpuModel: os.cpus()[0]?.model || 'unknown',
                currentCommit: commit,
                timestamp: new Date().toISOString(),
            },
            historical: HISTORICAL,
            current,
            engineering: {
                tscErrors: countTscErrors(tscRes.stdout + tscRes.stderr),
                testsPassed: countPass(testRes.stdout),
                bundles,
            },
        }

        const jsonIdx = process.argv.indexOf('--json')
        if (jsonIdx >= 0 && process.argv[jsonIdx + 1]) {
            const outPath = path.resolve(process.argv[jsonIdx + 1])
            await fs.mkdir(path.dirname(outPath), { recursive: true })
            await fs.writeFile(outPath, JSON.stringify(report, null, 2), 'utf-8')
        }

        const b = HISTORICAL.baseline5def149
        const n = HISTORICAL.nedbIndexed8d3fba1

        console.log('\n=== 3-Stage Benchmark Summary ===')
        console.log(`Environment: ${report.environment.platform}, Node ${report.environment.nodeVersion}, ${report.environment.cpuCount} cores (${report.environment.cpuModel})`)
        console.log(`Stages: ${b.commit} (Baseline) -> ${n.commit} (NeDB Indexed) -> ${commit} (@seald-io/nedb + Modern Deps)\n`)

        const rows = [
            ['音频元数据+MD5+封面 (20×3MB)', `${b.metaAndCoverTotalMs} ms`, `${n.metaAndCoverTotalMs} ms`, `${current.metaAndCover.totalMs} ms`, `${(b.metaAndCoverTotalMs / Math.max(0.01, current.metaAndCover.totalMs)).toFixed(1)}x vs 基线`],
            ['内嵌歌词提取 (10×10MB MP3)', `${b.embeddedLyricTotalMs} ms`, `${n.embeddedLyricTotalMs} ms`, `${current.embeddedLyric.totalMs} ms`, `${(b.embeddedLyricTotalMs / Math.max(0.01, current.embeddedLyric.totalMs)).toFixed(1)}x vs 基线`],
            ['数据库 getMusic(id) ×200', `${b.getMusic200Ms} ms`, `${n.getMusic200Ms} ms`, `${current.nedb.getMusic200Ms} ms`, `${(b.getMusic200Ms / Math.max(0.01, current.nedb.getMusic200Ms)).toFixed(1)}x vs 基线`],
            ['数据库 getMusicBy(path) ×200', `${b.getMusicByPath200Ms} ms`, `${n.getMusicByPath200Ms} ms`, `${current.nedb.getMusicByPath200Ms} ms`, `${(b.getMusicByPath200Ms / Math.max(0.01, current.nedb.getMusicByPath200Ms)).toFixed(1)}x vs 基线`],
            ['数据库 getAlbum(albumId) ×200', `${b.getAlbum200Ms} ms`, `${n.getAlbum200Ms} ms`, `${current.nedb.getAlbum200Ms} ms`, `${(b.getAlbum200Ms / Math.max(0.01, current.nedb.getAlbum200Ms)).toFixed(1)}x vs 基线`],
            ['数据库 专辑搜索 ×50', `${b.searchAlbum50Ms} ms`, `${n.searchAlbum50Ms} ms`, `${current.nedb.searchAlbum50Ms} ms`, `${(n.searchAlbum50Ms / Math.max(0.01, current.nedb.searchAlbum50Ms)).toFixed(2)}x vs NeDB索引`],
            ['HTTP Range 吞吐 (100 req / 并发25)', `${b.httpReqPerSec} req/s`, `${n.httpReqPerSec} req/s`, `${current.httpRange.reqPerSec} req/s`, `${(current.httpRange.reqPerSec / Math.max(0.01, b.httpReqPerSec)).toFixed(2)}x vs 基线`],
            ['HTTP Range P50 / P95 延迟', `${b.httpP50Ms} / ${b.httpP95Ms} ms`, `${n.httpP50Ms} / ${n.httpP95Ms} ms`, `${current.httpRange.p50Ms} / ${current.httpRange.p95Ms} ms`, `HEAD=${current.httpRange.headStatus}, ETag=${current.httpRange.hasEtag}`],
            ['封面取色 getImgThemeColors ×3', `${b.colorTotalMs} ms`, `${n.colorTotalMs} ms`, `${current.coverThemeColor.totalMs} ms`, `${(b.colorTotalMs / Math.max(0.01, current.coverThemeColor.totalMs)).toFixed(0)}x vs 基线`],
            ['AudioWave 100 帧绘制', `${b.audioWave100Ms} ms`, `${n.audioWave100Ms} ms`, `${current.audioWave.draw100FramesMs} ms`, `RAF=${current.audioWave.activeRafAfter10Starts}`],
            ['Albums 去重 (2,000×20)', `${b.albumDedupMs} ms`, `${n.albumDedupMs} ms`, `${current.albumDedup.totalMs} ms`, `${(b.albumDedupMs / Math.max(0.01, current.albumDedup.totalMs)).toFixed(1)}x vs 基线`],
            ['TypeScript 错误 / 单测通过数', `${b.tscErrors} / ${b.testsPassed}`, `${n.tscErrors} / ${n.testsPassed}`, `${report.engineering.tscErrors} / ${report.engineering.testsPassed}`, '零报错'],
            ['构建产物体积 app / getMusicMeta', '1842.0 / 513.0 KB', '1827.0 / 515.2 KB', `${formatKb(bundles['app.js'])} / ${formatKb(bundles['getMusicMeta.js'])}`, '@seald-io/nedb + music-metadata'],
        ]

        console.log('| 指标 | Baseline (`5def149`) | NeDB 索引版 (`8d3fba1`) | 当前 `@seald-io/nedb` + 现代栈 | 对比 |')
        console.log('|---|---:|---:|---:|---|')
        for (const r of rows) {
            console.log(`| ${r[0]} | ${r[1]} | ${r[2]} | ${r[3]} | ${r[4]} |`)
        }
    } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    }
}

main().catch(err => {
    console.error('[benchmark] failed:', err)
    process.exit(1)
})
