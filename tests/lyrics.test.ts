import assert from 'assert'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import ID3 from 'node-id3'
import {
    findActiveLyricIndex,
    formatLrcTimestamp,
    parseLrc,
    serializeSyltToLrc,
} from '../src/shareCommon/lrcParser'
import {
    decodeLyricBuffer,
    deleteCachedLyric,
    extractEmbeddedLyric,
    normalizeTrackQuery,
    readCachedLyric,
    readSidecarLyric,
    resolveLyricCachePath,
    writeCachedLyric,
} from '../src/utils/lyrics'
import { Music } from '../src/types/Music'

const runTest = async (name: string, fn: () => void | Promise<void>) => {
    await fn()
    console.log(`PASS: ${name}`)
}

const main = async () => {
    await runTest('parseLrc: standard timestamps, formats, metadata, inline tags', () => {
        const raw = [
            '\uFEFF[ti:Test Song]',
            '[ar:Test Artist]',
            '[al:Test Album]',
            '[by:Tester]',
            '[00:01.2] One digit frac',
            '[00:02.34] Two digit frac',
            '[00:03.456] Three digit frac',
            '[00:04:50] Colon frac',
            '[00:05] No frac',
            '[01:02:03.25] Hour format',
            '[00:06.00] <00:06.10>Hello <00:06.50>World',
            '[00:07.00]   ',
        ].join('\r\n')

        const parsed = parseLrc(raw)
        assert.strictEqual(parsed.synced, true)
        assert.deepStrictEqual(parsed.meta, {
            ti: 'Test Song',
            ar: 'Test Artist',
            al: 'Test Album',
            by: 'Tester',
        })
        assert.strictEqual(parsed.lines.length, 7)
        assert.ok(Math.abs(parsed.lines[0].time - 1.2) < 1e-6)
        assert.strictEqual(parsed.lines[0].text, 'One digit frac')
        assert.ok(Math.abs(parsed.lines[1].time - 2.34) < 1e-6)
        assert.ok(Math.abs(parsed.lines[2].time - 3.456) < 1e-6)
        assert.ok(Math.abs(parsed.lines[3].time - 4.5) < 1e-6)
        assert.ok(Math.abs(parsed.lines[4].time - 5.0) < 1e-6)
        assert.strictEqual(parsed.lines[5].text, 'Hello World')
        assert.ok(Math.abs(parsed.lines[6].time - 3723.25) < 1e-6)
        assert.strictEqual(parsed.lines[6].text, 'Hour format')
    })

    await runTest('parseLrc: multi-timestamp lines and sorting', () => {
        const raw = [
            '[00:20.00]Later line',
            '[00:05.00][00:15.00]Chorus line',
        ].join('\n')

        const parsed = parseLrc(raw)
        assert.strictEqual(parsed.synced, true)
        assert.deepStrictEqual(
            parsed.lines.map(l => ({ time: l.time, text: l.text })),
            [
                { time: 5, text: 'Chorus line' },
                { time: 15, text: 'Chorus line' },
                { time: 20, text: 'Later line' },
            ],
        )
    })

    await runTest('parseLrc: offset positive and negative clamping', () => {
        const pos = parseLrc('[offset:+500]\n[00:00.30]Intro\n[00:02.00]Verse')
        assert.strictEqual(pos.meta.offset, 500)
        assert.strictEqual(pos.lines[0].time, 0)
        assert.ok(Math.abs(pos.lines[1].time - 1.5) < 1e-6)

        const neg = parseLrc('[offset:-500]\n[00:01.00]Verse')
        assert.strictEqual(neg.meta.offset, -500)
        assert.ok(Math.abs(neg.lines[0].time - 1.5) < 1e-6)
    })

    await runTest('parseLrc: bilingual same-timestamp grouping', () => {
        const raw = [
            '[00:10.00]Hello world',
            '[00:10.00]你好世界',
            '[00:10.00]Hello world',
            '[00:10.00]Bonjour le monde',
        ].join('\n')

        const parsed = parseLrc(raw)
        assert.strictEqual(parsed.lines.length, 1)
        assert.strictEqual(parsed.lines[0].text, 'Hello world')
        assert.deepStrictEqual(parsed.lines[0].subLines, ['你好世界', 'Bonjour le monde'])
    })

    await runTest('parseLrc: plain text fallback', () => {
        const raw = [
            '[ti:Poem]',
            '[ar:Author]',
            '',
            'First line',
            '',
            '',
            'Second line',
            '',
        ].join('\n')

        const parsed = parseLrc(raw)
        assert.strictEqual(parsed.synced, false)
        assert.deepStrictEqual(parsed.lines, [])
        assert.deepStrictEqual(parsed.plainLines, ['First line', '', 'Second line'])
        assert.strictEqual(parsed.meta.ti, 'Poem')
    })

    await runTest('findActiveLyricIndex: boundaries and float precision', () => {
        const lines = [
            { time: 1.0, text: 'A' },
            { time: 3.5, text: 'B' },
            { time: 10.0, text: 'C' },
        ]
        assert.strictEqual(findActiveLyricIndex([], 5), -1)
        assert.strictEqual(findActiveLyricIndex(lines, 0.5), -1)
        assert.strictEqual(findActiveLyricIndex(lines, 0.996), 0)
        assert.strictEqual(findActiveLyricIndex(lines, 1.0), 0)
        assert.strictEqual(findActiveLyricIndex(lines, 2.5), 0)
        assert.strictEqual(findActiveLyricIndex(lines, 3.497), 1)
        assert.strictEqual(findActiveLyricIndex(lines, 9.9), 1)
        assert.strictEqual(findActiveLyricIndex(lines, 10.0), 2)
        assert.strictEqual(findActiveLyricIndex(lines, 99.0), 2)
    })

    await runTest('formatLrcTimestamp and serializeSyltToLrc', () => {
        assert.strictEqual(formatLrcTimestamp(0), '[00:00.00]')
        assert.strictEqual(formatLrcTimestamp(65.432), '[01:05.43]')
        assert.strictEqual(formatLrcTimestamp(-2), '[00:00.00]')

        const serialized = serializeSyltToLrc([
            { text: 'First line', timeStamp: 1250 },
            { text: '   ', timeStamp: 2000 },
            { text: 'Line\ntwo', timeStamp: 61500 },
        ])
        assert.strictEqual(serialized, '[00:01.25]First line\n[01:01.50]Line two')
    })

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-lyrics-test-'))
    try {
        const musicDir = path.join(tmpRoot, 'music')
        const lrcDir = path.join(tmpRoot, 'config', 'lrc')
        const opts = { musicDir, lrcDir }

        await runTest('resolveLyricCachePath: mirroring, unicode, multi-dot, prefix collision, outside root', () => {
            assert.strictEqual(
                resolveLyricCachePath(path.join(musicDir, 'Artist/Album/Song.mp3'), opts),
                path.join(lrcDir, 'Artist/Album/Song.lrc'),
            )
            assert.strictEqual(
                resolveLyricCachePath(path.join(musicDir, '周杰伦/魔杰座/稻香.mp3'), opts),
                path.join(lrcDir, '周杰伦/魔杰座/稻香.lrc'),
            )
            assert.strictEqual(
                resolveLyricCachePath(path.join(musicDir, 'Mix/track.v2.live.flac'), opts),
                path.join(lrcDir, 'Mix/track.v2.live.lrc'),
            )
            assert.strictEqual(
                resolveLyricCachePath(path.join(musicDir, 'root-song.mp3'), opts),
                path.join(lrcDir, 'root-song.lrc'),
            )
            // Prefix collision: /.../music2/song.mp3 must NOT be treated as inside /.../music
            const siblingPath = path.join(tmpRoot, 'music2', 'song.mp3')
            const siblingCache = resolveLyricCachePath(siblingPath, opts)
            assert.ok(siblingCache.startsWith(lrcDir + path.sep))
            const expectedSiblingRel = path.relative(path.parse(siblingPath).root, siblingPath)
            const expectedSiblingLrc = path.join(
                lrcDir,
                path.parse(expectedSiblingRel).dir,
                `${path.parse(expectedSiblingRel).name}.lrc`,
            )
            assert.strictEqual(siblingCache, expectedSiblingLrc)

            // Outside MUSIC_DIR path stays safely under lrcDir
            const outsidePath = '/var/external/audio/demo.mp3'
            const outsideCache = resolveLyricCachePath(outsidePath, opts)
            assert.ok(outsideCache.startsWith(lrcDir + path.sep))
            assert.strictEqual(outsideCache, path.join(lrcDir, 'var/external/audio/demo.lrc'))
        })

        await runTest('writeCachedLyric / readCachedLyric / deleteCachedLyric', async () => {
            const audioPath = path.join(musicDir, '周杰伦/魔杰座/稻香.mp3')
            assert.strictEqual(await readCachedLyric(audioPath, opts), null)
            assert.strictEqual(await writeCachedLyric(audioPath, '   ', opts), null)

            const savedPath = await writeCachedLyric(audioPath, '[00:01.00]还记得你说家', opts)
            assert.strictEqual(savedPath, path.join(lrcDir, '周杰伦/魔杰座/稻香.lrc'))
            assert.strictEqual(await readCachedLyric(audioPath, opts), '[00:01.00]还记得你说家')
            assert.strictEqual(await deleteCachedLyric(audioPath, opts), true)
            assert.strictEqual(await deleteCachedLyric(audioPath, opts), false)
            assert.strictEqual(await readCachedLyric(audioPath, opts), null)
        })

        await runTest('decodeLyricBuffer and readSidecarLyric (.lrc and .LRC)', async () => {
            const bomUtf8 = Buffer.from('\uFEFF[00:00.50]你好', 'utf-8')
            assert.strictEqual(decodeLyricBuffer(bomUtf8), '[00:00.50]你好')

            const utf16le = Buffer.concat([
                Buffer.from([0xff, 0xfe]),
                Buffer.from('[00:00.50]UTF16LE', 'utf16le'),
            ])
            assert.strictEqual(decodeLyricBuffer(utf16le), '[00:00.50]UTF16LE')

            const sidecarDir = path.join(musicDir, 'SidecarTest')
            await fs.mkdir(sidecarDir, { recursive: true })
            const songA = path.join(sidecarDir, 'SongA.mp3')
            const songB = path.join(sidecarDir, 'SongB.mp3')
            await fs.writeFile(path.join(sidecarDir, 'SongA.lrc'), '[00:01.00]Exact sidecar', 'utf-8')
            await fs.writeFile(path.join(sidecarDir, 'SongB.LRC'), '[00:02.00]Uppercase sidecar', 'utf-8')

            assert.strictEqual(await readSidecarLyric(songA), '[00:01.00]Exact sidecar')
            assert.strictEqual(await readSidecarLyric(songB), '[00:02.00]Uppercase sidecar')
            assert.strictEqual(await readSidecarLyric(path.join(sidecarDir, 'Missing.mp3')), null)
        })

        await runTest('extractEmbeddedLyric: USLT synced, USLT plain, SYLT', async () => {
            const embDir = path.join(musicDir, 'Embedded')
            await fs.mkdir(embDir, { recursive: true })
            const dummyFrame = Buffer.alloc(128, 0)

            const syncedUsltPath = path.join(embDir, 'uslt-synced.mp3')
            const syncedBuf = ID3.write(
                {
                    title: 'Synced USLT',
                    unsynchronisedLyrics: {
                        language: 'eng',
                        text: '[00:01.00]Embedded synced line',
                    },
                },
                dummyFrame,
            )
            await fs.writeFile(syncedUsltPath, syncedBuf)
            const syncedMusic: Music = {
                id: '1',
                path: syncedUsltPath,
                title: 'Synced USLT',
                artist: 'Tester',
                album: '',
                genre: '',
                size: syncedBuf.length,
                extraInfo: {},
            }
            assert.strictEqual(await extractEmbeddedLyric(syncedMusic), '[00:01.00]Embedded synced line')

            const plainUsltPath = path.join(embDir, 'uslt-plain.mp3')
            const plainBuf = ID3.write(
                {
                    title: 'Plain USLT',
                    unsynchronisedLyrics: {
                        language: 'eng',
                        text: 'Line one\nLine two',
                    },
                },
                dummyFrame,
            )
            await fs.writeFile(plainUsltPath, plainBuf)
            const plainMusic: Music = {
                id: '2',
                path: plainUsltPath,
                title: 'Plain USLT',
                artist: 'Tester',
                album: '',
                genre: '',
                size: plainBuf.length,
                extraInfo: {},
            }
            assert.strictEqual(await extractEmbeddedLyric(plainMusic), 'Line one\nLine two')

            const syltPath = path.join(embDir, 'sylt.mp3')
            const syltBuf = ID3.write(
                {
                    title: 'SYLT Track',
                    synchronisedLyrics: [
                        {
                            language: 'eng',
                            timeStampFormat: 2,
                            contentType: 1,
                            synchronisedText: [
                                { text: 'First beat', timeStamp: 500 },
                                { text: 'Second beat', timeStamp: 2500 },
                            ],
                        },
                    ],
                },
                dummyFrame,
            )
            await fs.writeFile(syltPath, syltBuf)
            const syltMusic: Music = {
                id: '3',
                path: syltPath,
                title: 'SYLT Track',
                artist: 'Tester',
                album: '',
                genre: '',
                size: syltBuf.length,
                extraInfo: {},
            }
            assert.strictEqual(
                await extractEmbeddedLyric(syltMusic),
                '[00:00.50]First beat\n[00:02.50]Second beat',
            )
        })

        await runTest('normalizeTrackQuery: extension, track index, artist split', () => {
            assert.deepStrictEqual(normalizeTrackQuery('01. 周杰伦 - 稻香.mp3', ''), {
                title: '稻香',
                artist: '周杰伦',
                album: '',
            })
            assert.deepStrictEqual(normalizeTrackQuery('02 - Hello.flac', 'Adele', '25'), {
                title: 'Hello',
                artist: 'Adele',
                album: '25',
            })
            assert.deepStrictEqual(normalizeTrackQuery('晴天.mp3', '周杰伦'), {
                title: '晴天',
                artist: '周杰伦',
                album: '',
            })
        })
    } finally {
        await fs.rm(tmpRoot, { recursive: true, force: true })
    }

    console.log('\nALL LYRICS UNIT TESTS PASSED')
}

main().catch(err => {
    console.error('TEST FAILED:', err)
    process.exit(1)
})
