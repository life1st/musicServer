import path from 'path'
import { describe, it, expect, vi } from 'vitest'
import {
    buildMp3TranscodeArgs,
    FiloSlotPool,
    getTranscodeCachePath,
    isTranscodeQueryEnabled,
    shouldTranscodeToMp3,
    TRANSCODE_BITRATE,
    TRANSCODE_SAMPLE_RATE,
    TRANSCODE_SIZE_THRESHOLD_BYTES,
} from '../../src/utils/transcode'

describe('transcode pure utils', () => {
    describe('isTranscodeQueryEnabled', () => {
        it('enables transcode for truthy tokens (including array query params)', () => {
            expect(isTranscodeQueryEnabled('1')).toBe(true)
            expect(isTranscodeQueryEnabled('true')).toBe(true)
            expect(isTranscodeQueryEnabled('ON')).toBe(true)
            expect(isTranscodeQueryEnabled(' mp3 ')).toBe(true)
            expect(isTranscodeQueryEnabled(['true', 'false'])).toBe(true)
        })

        it('disables transcode for falsy, missing, or unknown values', () => {
            expect(isTranscodeQueryEnabled(undefined)).toBe(false)
            expect(isTranscodeQueryEnabled(null)).toBe(false)
            expect(isTranscodeQueryEnabled('')).toBe(false)
            expect(isTranscodeQueryEnabled('0')).toBe(false)
            expect(isTranscodeQueryEnabled('false')).toBe(false)
            expect(isTranscodeQueryEnabled('flac')).toBe(false)
        })
    })

    describe('shouldTranscodeToMp3', () => {
        const overThreshold = TRANSCODE_SIZE_THRESHOLD_BYTES + 1

        it('returns false when disabled or inputs are invalid', () => {
            expect(shouldTranscodeToMp3('/m/a.flac', overThreshold, false)).toBe(false)
            expect(shouldTranscodeToMp3('', overThreshold, true)).toBe(false)
            expect(shouldTranscodeToMp3('/m/a.flac', 0, true)).toBe(false)
            expect(shouldTranscodeToMp3('/m/a.flac', -10, true)).toBe(false)
            expect(shouldTranscodeToMp3('/m/a.flac', NaN, true)).toBe(false)
        })

        it('always transcodes video containers regardless of size', () => {
            expect(shouldTranscodeToMp3('/m/clip.mp4', 100, true)).toBe(true)
            expect(shouldTranscodeToMp3('/m/clip.MKV', 100, true)).toBe(true)
            expect(shouldTranscodeToMp3('/m/clip.webm', 100, true)).toBe(true)
            expect(shouldTranscodeToMp3('/m/clip.mov', 100, true)).toBe(true)
        })

        it('transcodes lossless audio only when strictly above size threshold', () => {
            expect(shouldTranscodeToMp3('/m/a.flac', TRANSCODE_SIZE_THRESHOLD_BYTES, true)).toBe(false)
            expect(shouldTranscodeToMp3('/m/a.FLAC', overThreshold, true)).toBe(true)
            expect(shouldTranscodeToMp3('/m/a.wav', overThreshold, true)).toBe(true)
            expect(shouldTranscodeToMp3('/m/a.ape', overThreshold, true)).toBe(true)
            expect(shouldTranscodeToMp3('/m/a.aiff', overThreshold, true)).toBe(true)
            expect(shouldTranscodeToMp3('/m/a.alac', 1024, true, 512)).toBe(true)
        })

        it('never transcodes already-lossy audio formats', () => {
            expect(shouldTranscodeToMp3('/m/a.mp3', overThreshold, true)).toBe(false)
            expect(shouldTranscodeToMp3('/m/a.ogg', overThreshold, true)).toBe(false)
            expect(shouldTranscodeToMp3('/m/a.opus', overThreshold, true)).toBe(false)
            expect(shouldTranscodeToMp3('/m/a.m4a', overThreshold, true)).toBe(false)
        })
    })

    describe('getTranscodeCachePath', () => {
        it('mirrors relative directory structure under cacheDir for files inside musicDir', () => {
            const result = getTranscodeCachePath('/lib/music/Jay/Album/01.flac', {
                musicDir: '/lib/music',
                cacheDir: '/lib/cache',
            })
            expect(result).toBe(path.join('/lib/cache', 'Jay/Album', '01.mp3'))
        })

        it('hashes external paths under _external directory deterministically', () => {
            const a = getTranscodeCachePath('/other/place/song.wav', {
                musicDir: '/lib/music',
                cacheDir: '/lib/cache',
            })
            const b = getTranscodeCachePath('/other/place/song.wav', {
                musicDir: '/lib/music',
                cacheDir: '/lib/cache',
            })
            const c = getTranscodeCachePath('/other/place/other.wav', {
                musicDir: '/lib/music',
                cacheDir: '/lib/cache',
            })
            expect(a).toBe(b)
            expect(a).not.toBe(c)
            expect(a).toMatch(/\/lib\/cache\/_external\/[a-f0-9]{64}\.mp3$/)
        })
    })

    describe('buildMp3TranscodeArgs', () => {
        it('builds ffmpeg args with configured bitrate and sample rate', () => {
            expect(buildMp3TranscodeArgs('/in/song.flac', '/out/song.mp3')).toEqual([
                '-y',
                '-hide_banner',
                '-loglevel',
                'error',
                '-i',
                '/in/song.flac',
                '-vn',
                '-map_metadata',
                '0',
                '-c:a',
                'libmp3lame',
                '-b:a',
                TRANSCODE_BITRATE,
                '-ar',
                TRANSCODE_SAMPLE_RATE,
                '-f',
                'mp3',
                '/out/song.mp3',
            ])
        })
    })

    describe('FiloSlotPool', () => {
        it('evicts and cancels the most recently added slot when full, preserving slot 1', () => {
            const pool = new FiloSlotPool<{ id: number; cancel: () => void }>(2)
            const j1 = { id: 1, cancel: vi.fn() }
            const j2 = { id: 2, cancel: vi.fn() }
            const j3 = { id: 3, cancel: vi.fn() }

            expect(pool.register(j1)).toBeNull()
            expect(pool.register(j2)).toBeNull()
            expect(pool.size).toBe(2)

            const evicted = pool.register(j3)
            expect(evicted).toBe(j2)
            expect(j2.cancel).toHaveBeenCalledTimes(1)
            expect(j1.cancel).not.toHaveBeenCalled()
            expect(j3.cancel).not.toHaveBeenCalled()
            expect(pool.size).toBe(2)

            pool.remove(j1)
            expect(pool.size).toBe(1)
            pool.remove(j2) // no-op for already evicted entry
            expect(pool.size).toBe(1)
        })

        it('enforces a minimum slot count of 1', () => {
            const pool = new FiloSlotPool<{ cancel: () => void }>(0)
            const j1 = { cancel: vi.fn() }
            const j2 = { cancel: vi.fn() }
            pool.register(j1)
            expect(pool.register(j2)).toBe(j1)
            expect(j1.cancel).toHaveBeenCalledTimes(1)
            expect(pool.size).toBe(1)
        })
    })
})
