import path from 'path'
import { describe, it, expect } from 'vitest'
import {
    findActiveLyricIndex,
    formatLrcTimestamp,
    parseLrc,
    serializeSyltToLrc,
} from '../../src/shareCommon/lrcParser'
import {
    decodeLyricBuffer,
    normalizeTrackQuery,
    resolveLyricCachePath,
} from '../../src/utils/lyrics'

describe('lrcParser', () => {
    it('parses standard timestamps, formats, metadata, and inline tags', () => {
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
        expect(parsed.synced).toBe(true)
        expect(parsed.meta).toEqual({
            ti: 'Test Song',
            ar: 'Test Artist',
            al: 'Test Album',
            by: 'Tester',
        })
        expect(parsed.lines).toHaveLength(7)
        expect(Math.abs(parsed.lines[0].time - 1.2)).toBeLessThan(1e-6)
        expect(parsed.lines[0].text).toBe('One digit frac')
        expect(Math.abs(parsed.lines[1].time - 2.34)).toBeLessThan(1e-6)
        expect(Math.abs(parsed.lines[2].time - 3.456)).toBeLessThan(1e-6)
        expect(Math.abs(parsed.lines[3].time - 4.5)).toBeLessThan(1e-6)
        expect(Math.abs(parsed.lines[4].time - 5.0)).toBeLessThan(1e-6)
        expect(parsed.lines[5].text).toBe('Hello World')
        expect(Math.abs(parsed.lines[6].time - 3723.25)).toBeLessThan(1e-6)
        expect(parsed.lines[6].text).toBe('Hour format')
    })

    it('expands multi-timestamp lines and sorts them', () => {
        const raw = [
            '[00:20.00]Later line',
            '[00:05.00][00:15.00]Chorus line',
        ].join('\n')

        const parsed = parseLrc(raw)
        expect(parsed.synced).toBe(true)
        expect(parsed.lines.map(l => ({ time: l.time, text: l.text }))).toEqual([
            { time: 5, text: 'Chorus line' },
            { time: 15, text: 'Chorus line' },
            { time: 20, text: 'Later line' },
        ])
    })

    it('applies positive and negative offset with clamping at 0', () => {
        const pos = parseLrc('[offset:+500]\n[00:00.30]Intro\n[00:02.00]Verse')
        expect(pos.meta.offset).toBe(500)
        expect(pos.lines[0].time).toBe(0)
        expect(Math.abs(pos.lines[1].time - 1.5)).toBeLessThan(1e-6)

        const neg = parseLrc('[offset:-500]\n[00:01.00]Verse')
        expect(neg.meta.offset).toBe(-500)
        expect(Math.abs(neg.lines[0].time - 1.5)).toBeLessThan(1e-6)
    })

    it('groups bilingual same-timestamp lines', () => {
        const raw = [
            '[00:10.00]Hello world',
            '[00:10.00]你好世界',
            '[00:10.00]Hello world',
            '[00:10.00]Bonjour le monde',
        ].join('\n')

        const parsed = parseLrc(raw)
        expect(parsed.lines).toHaveLength(1)
        expect(parsed.lines[0].text).toBe('Hello world')
        expect(parsed.lines[0].subLines).toEqual(['你好世界', 'Bonjour le monde'])
    })

    it('falls back to plain text lines when unsynced', () => {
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
        expect(parsed.synced).toBe(false)
        expect(parsed.lines).toEqual([])
        expect(parsed.plainLines).toEqual(['First line', '', 'Second line'])
        expect(parsed.meta.ti).toBe('Poem')
    })

    it('findActiveLyricIndex handles boundaries and float precision', () => {
        const lines = [
            { time: 1.0, text: 'A' },
            { time: 3.5, text: 'B' },
            { time: 10.0, text: 'C' },
        ]
        expect(findActiveLyricIndex([], 5)).toBe(-1)
        expect(findActiveLyricIndex(lines, 0.5)).toBe(-1)
        expect(findActiveLyricIndex(lines, 0.996)).toBe(0)
        expect(findActiveLyricIndex(lines, 1.0)).toBe(0)
        expect(findActiveLyricIndex(lines, 2.5)).toBe(0)
        expect(findActiveLyricIndex(lines, 3.497)).toBe(1)
        expect(findActiveLyricIndex(lines, 9.9)).toBe(1)
        expect(findActiveLyricIndex(lines, 10.0)).toBe(2)
        expect(findActiveLyricIndex(lines, 99.0)).toBe(2)
    })

    it('formats timestamps and serializes SYLT to LRC', () => {
        expect(formatLrcTimestamp(0)).toBe('[00:00.00]')
        expect(formatLrcTimestamp(65.432)).toBe('[01:05.43]')
        expect(formatLrcTimestamp(-2)).toBe('[00:00.00]')

        const serialized = serializeSyltToLrc([
            { text: 'First line', timeStamp: 1250 },
            { text: '   ', timeStamp: 2000 },
            { text: 'Line\ntwo', timeStamp: 61500 },
        ])
        expect(serialized).toBe('[00:01.25]First line\n[01:01.50]Line two')
    })

    it('resolveLyricCachePath mirrors structure, handles unicode, multi-dot, prefix collision, and outside root', () => {
        const tmpRoot = '/tmp/musicserver-lyrics-unit'
        const musicDir = path.join(tmpRoot, 'music')
        const lrcDir = path.join(tmpRoot, 'config', 'lrc')
        const opts = { musicDir, lrcDir }

        expect(resolveLyricCachePath(path.join(musicDir, 'Artist/Album/Song.mp3'), opts))
            .toBe(path.join(lrcDir, 'Artist/Album/Song.lrc'))
        expect(resolveLyricCachePath(path.join(musicDir, '周杰伦/魔杰座/稻香.mp3'), opts))
            .toBe(path.join(lrcDir, '周杰伦/魔杰座/稻香.lrc'))
        expect(resolveLyricCachePath(path.join(musicDir, 'Mix/track.v2.live.flac'), opts))
            .toBe(path.join(lrcDir, 'Mix/track.v2.live.lrc'))
        expect(resolveLyricCachePath(path.join(musicDir, 'root-song.mp3'), opts))
            .toBe(path.join(lrcDir, 'root-song.lrc'))

        // Prefix collision: /.../music2/song.mp3 must NOT be treated as inside /.../music
        const siblingPath = path.join(tmpRoot, 'music2', 'song.mp3')
        const siblingCache = resolveLyricCachePath(siblingPath, opts)
        expect(siblingCache.startsWith(lrcDir + path.sep)).toBe(true)
        const expectedSiblingRel = path.relative(path.parse(siblingPath).root, siblingPath)
        const expectedSiblingLrc = path.join(
            lrcDir,
            path.parse(expectedSiblingRel).dir,
            `${path.parse(expectedSiblingRel).name}.lrc`,
        )
        expect(siblingCache).toBe(expectedSiblingLrc)

        // Outside MUSIC_DIR path stays safely under lrcDir
        const outsidePath = '/var/external/audio/demo.mp3'
        const outsideCache = resolveLyricCachePath(outsidePath, opts)
        expect(outsideCache.startsWith(lrcDir + path.sep)).toBe(true)
        expect(outsideCache).toBe(path.join(lrcDir, 'var/external/audio/demo.lrc'))
    })

    it('decodeLyricBuffer strips UTF-8 BOM and decodes UTF-16LE', () => {
        const bomUtf8 = Buffer.from('\uFEFF[00:00.50]你好', 'utf-8')
        expect(decodeLyricBuffer(bomUtf8)).toBe('[00:00.50]你好')

        const utf16le = Buffer.concat([
            Buffer.from([0xff, 0xfe]),
            Buffer.from('[00:00.50]UTF16LE', 'utf16le'),
        ])
        expect(decodeLyricBuffer(utf16le)).toBe('[00:00.50]UTF16LE')
    })

    it('normalizeTrackQuery strips extension, track index, and splits artist', () => {
        expect(normalizeTrackQuery('01. 周杰伦 - 稻香.mp3', '')).toEqual({
            title: '稻香',
            artist: '周杰伦',
            album: '',
        })
        expect(normalizeTrackQuery('02 - Hello.flac', 'Adele', '25')).toEqual({
            title: 'Hello',
            artist: 'Adele',
            album: '25',
        })
        expect(normalizeTrackQuery('晴天.mp3', '周杰伦')).toEqual({
            title: '晴天',
            artist: '周杰伦',
            album: '',
        })
    })
})
