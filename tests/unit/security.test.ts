import crypto from 'crypto'
import path from 'path'
import { describe, it, expect } from 'vitest'
import {
    escapeRegExp,
    isPathInsideDir,
    parsePagination,
    sanitizeSearchQuery,
} from '../../src/utils/security'
import { isMusicFile } from '../../src/utils/file'
import { genMusicKeyword } from '../../src/utils/music'
import { getAlbumId } from '../../src/utils/album'
import {
    computeScanWorkerCount,
    shouldIgnoreEntry,
    shouldIgnorePath,
} from '../../src/utils/scanner'
import {
    FiloSlotPool,
    TRANSCODE_SIZE_THRESHOLD_BYTES,
    buildMp3TranscodeArgs,
    getTranscodeCachePath,
    isTranscodeQueryEnabled,
    shouldTranscodeToMp3,
} from '../../src/utils/transcode'

describe('security, file, album, scanner, and transcode pure utils', () => {
    it('security utils: escapeRegExp, sanitizeSearchQuery, isPathInsideDir, parsePagination', () => {
        expect(escapeRegExp('a+b*(c)?[d]')).toBe('a\\+b\\*\\(c\\)\\?\\[d\\]')
        expect(sanitizeSearchQuery('  hello world  ', 5)).toBe('hello')
        expect(sanitizeSearchQuery(null)).toBe('')
        expect(isPathInsideDir('/tmp/base', '/tmp/base/file.jpg')).toBe(true)
        expect(isPathInsideDir('/tmp/base', '/tmp/base2/file.jpg')).toBe(false)
        expect(isPathInsideDir('/tmp/base', '/tmp/base/../secret')).toBe(false)
        expect(parsePagination('abc', '-5', 30, 100)).toEqual({ page: 0, limit: 30 })
        expect(parsePagination('2', '500', 30, 100)).toEqual({ page: 2, limit: 100 })
        expect(parsePagination('-3', '15', 30, 100)).toEqual({ page: 0, limit: 15 })
    })

    it('isMusicFile handles multi-format and false-positive rejection', () => {
        expect(isMusicFile('/a/b/song.mp3')).toBe(true)
        expect(isMusicFile('/a/b/song.FLAC')).toBe(true)
        expect(isMusicFile('/a/b/song.m4a')).toBe(true)
        expect(isMusicFile('/a/b/song.ogg')).toBe(true)
        expect(isMusicFile('/a/b/song.opus')).toBe(true)
        expect(isMusicFile('/a/b/song.wav')).toBe(true)
        expect(isMusicFile('/a/b/song.mp3.bak')).toBe(false)
        expect(isMusicFile('/a/b/cover.jpg')).toBe(false)
    })

    it('computeScanWorkerCount applies low-spec safe caps and env override', () => {
        const mb = 1024 * 1024
        expect(computeScanWorkerCount({ envConcurrency: '', cpuCount: 1, totalMemBytes: 2048 * mb })).toBe(1)
        expect(computeScanWorkerCount({ envConcurrency: '', cpuCount: 2, totalMemBytes: 2048 * mb })).toBe(1)
        expect(computeScanWorkerCount({ envConcurrency: '', cpuCount: 4, totalMemBytes: 512 * mb })).toBe(1)
        expect(computeScanWorkerCount({ envConcurrency: '', cpuCount: 4, totalMemBytes: 2048 * mb })).toBe(3)
        expect(computeScanWorkerCount({ envConcurrency: '', cpuCount: 8, totalMemBytes: 16384 * mb })).toBe(4)
        expect(computeScanWorkerCount({ envConcurrency: '6', cpuCount: 2, totalMemBytes: 512 * mb })).toBe(6)
        expect(computeScanWorkerCount({ envConcurrency: '99', cpuCount: 8, totalMemBytes: 16384 * mb })).toBe(16)
    })

    it('shouldIgnoreEntry filters junk/dot files and keeps normal albums', () => {
        expect(shouldIgnoreEntry('._track.mp3')).toBe(true)
        expect(shouldIgnoreEntry('.DS_Store')).toBe(true)
        expect(shouldIgnoreEntry('@eaDir')).toBe(true)
        expect(shouldIgnoreEntry('raw')).toBe(true)
        expect(shouldIgnoreEntry('raw.mp3')).toBe(false)
        expect(shouldIgnoreEntry('My Raw Album')).toBe(false)
        expect(shouldIgnoreEntry('My Streams Album')).toBe(false)
        expect(shouldIgnoreEntry('customIgnore', new Set(['customIgnore']))).toBe(true)
    })

    it('shouldIgnorePath handles relative ignored segments, hidden parent dirs, and outside paths', () => {
        expect(shouldIgnorePath('/home/.local/music/Artist/Album/song.mp3', '/home/.local/music')).toBe(false)
        expect(shouldIgnorePath('/home/.local/music/Artist/._song.mp3', '/home/.local/music')).toBe(true)
        expect(shouldIgnorePath('/home/.local/music/@eaDir/song.mp3', '/home/.local/music')).toBe(true)
        expect(shouldIgnorePath('/home/.local/music/Artist/raw/song.flac', '/home/.local/music')).toBe(true)
        expect(shouldIgnorePath('/home/.local/music/raw/song.mp3', '/home/.local/music')).toBe(true)
        expect(shouldIgnorePath('/home/.local/music/Artist/My Raw Album/raw.mp3', '/home/.local/music')).toBe(false)
        expect(shouldIgnorePath('/home/.local/music/My Streams Album/song.mp3', '/home/.local/music')).toBe(false)
        expect(shouldIgnorePath('/other/.hidden/song.mp3', '/music')).toBe(false)
        expect(shouldIgnorePath('/other/.hidden/._song.mp3', '/music')).toBe(true)
        expect(shouldIgnorePath('/other/@eaDir/song.mp3')).toBe(true)
        expect(shouldIgnorePath('')).toBe(false)
    })

    it('getAlbumId preserves legacy /music MD5 and supports custom musicDir', () => {
        const md5 = (s: string) => crypto.createHash('md5').update(s).digest('hex')

        expect(getAlbumId({ path: '/music/Artist/Album/track.mp3' } as never, '/music')).toBe(md5('ArtistAlbum'))
        expect(getAlbumId({ path: '/music/track.mp3' } as never, '/music')).toBe(md5('root'))
        expect(getAlbumId({ path: '/tmp/custom-lib/Jazz/Night/track.mp3' } as never, '/tmp/custom-lib')).toBe(md5('JazzNight'))
    })

    it('genMusicKeyword safely coerces non-string metadata fields without throwing', () => {
        const kw = genMusicKeyword({
            id: 'kw-1',
            path: '/music/ArtistX/AlbumY/Track01.mp3',
            title: 12345 as never,
            artist: ['Jay', 'Chou'] as never,
            album: { text: 'Fantasy' } as never,
            genre: ['Pop', 17] as never,
            size: 100,
            extraInfo: {},
        })
        expect(kw).toContain('12345')
        expect(kw).toContain('jay chou')
        expect(kw).toContain('fantasy')
        expect(kw).toContain('pop 17')
        expect(kw).toContain('track01')
    })

    it('transcode handles query flag, >20MB lossless threshold, cache mapping, args, and FiloSlotPool', () => {
        expect(isTranscodeQueryEnabled('1')).toBe(true)
        expect(isTranscodeQueryEnabled('true')).toBe(true)
        expect(isTranscodeQueryEnabled('on')).toBe(true)
        expect(isTranscodeQueryEnabled('mp3')).toBe(true)
        expect(isTranscodeQueryEnabled('0')).toBe(false)
        expect(isTranscodeQueryEnabled('false')).toBe(false)
        expect(isTranscodeQueryEnabled(undefined)).toBe(false)

        expect(shouldTranscodeToMp3('/music/a.flac', TRANSCODE_SIZE_THRESHOLD_BYTES + 1, true)).toBe(true)
        expect(shouldTranscodeToMp3('/music/a.wav', TRANSCODE_SIZE_THRESHOLD_BYTES + 100, true)).toBe(true)
        expect(shouldTranscodeToMp3('/music/a.flac', TRANSCODE_SIZE_THRESHOLD_BYTES, true)).toBe(false)
        expect(shouldTranscodeToMp3('/music/a.flac', TRANSCODE_SIZE_THRESHOLD_BYTES + 1, false)).toBe(false)
        expect(shouldTranscodeToMp3('/music/a.mp3', TRANSCODE_SIZE_THRESHOLD_BYTES + 1, true)).toBe(false)
        // Video containers transcode to audio-only MP3 regardless of 20MB threshold when transcode=1
        expect(shouldTranscodeToMp3('/music/mv.mp4', 5 * 1024 * 1024, true)).toBe(true)
        expect(shouldTranscodeToMp3('/music/mv.mkv', 1024, true)).toBe(true)
        expect(shouldTranscodeToMp3('/music/mv.mp4', 5 * 1024 * 1024, false)).toBe(false)
        expect(shouldTranscodeToMp3('/music/mv.mp4', 0, true)).toBe(false)

        const insideCache = getTranscodeCachePath('/music/Artist/Album/Track.flac', {
            musicDir: '/music',
            cacheDir: '/config/transcode_cache',
        })
        expect(insideCache).toBe(path.join('/config/transcode_cache', 'Artist', 'Album', 'Track.mp3'))

        const extCache1 = getTranscodeCachePath('/other/dir/Track.flac', {
            musicDir: '/music',
            cacheDir: '/config/transcode_cache',
        })
        const extCache2 = getTranscodeCachePath('/other/dir/Track.flac', {
            musicDir: '/music',
            cacheDir: '/config/transcode_cache',
        })
        expect(extCache1).toBe(extCache2)
        expect(extCache1.startsWith(path.join('/config/transcode_cache', '_external'))).toBe(true)
        expect(extCache1.endsWith('.mp3')).toBe(true)

        const args = buildMp3TranscodeArgs('/music/a.flac', 'pipe:1')
        expect(args).toContain('libmp3lame')
        expect(args).toContain('320k')
        expect(args).toContain('-vn')
        expect(args[args.length - 1]).toBe('pipe:1')

        // FILO slot pool: job 1 & 2 stay running, job 3 evicts job 2 while keeping job 1
        const cancelled: string[] = []
        const pool = new FiloSlotPool<{ id: string; cancel: () => void }>(2)
        const j1 = { id: 'j1', cancel: () => cancelled.push('j1') }
        const j2 = { id: 'j2', cancel: () => cancelled.push('j2') }
        const j3 = { id: 'j3', cancel: () => cancelled.push('j3') }
        const j4 = { id: 'j4', cancel: () => cancelled.push('j4') }

        expect(pool.register(j1)).toBeNull()
        expect(pool.register(j2)).toBeNull()
        expect(pool.size).toBe(2)
        expect(pool.register(j3)).toBe(j2)
        expect(cancelled).toEqual(['j2'])
        expect(pool.size).toBe(2)

        pool.remove(j1)
        expect(pool.size).toBe(1)
        expect(pool.register(j4)).toBeNull()
        expect(pool.size).toBe(2)
    })
})
