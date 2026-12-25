import { describe, it, expect } from 'vitest'
import { buildFfmpegMetadataArgs, isMusicFile } from '../../src/utils/file'

describe('file utils', () => {
    describe('isMusicFile', () => {
        it('accepts supported audio extensions case-insensitively', () => {
            expect(isMusicFile('/a/b/song.mp3')).toBe(true)
            expect(isMusicFile('/a/b/song.FLAC')).toBe(true)
            expect(isMusicFile('/a/b/song.m4a')).toBe(true)
            expect(isMusicFile('/a/b/song.MP4')).toBe(true)
            expect(isMusicFile('/a/b/song.aac')).toBe(true)
            expect(isMusicFile('/a/b/song.ogg')).toBe(true)
            expect(isMusicFile('/a/b/song.wav')).toBe(true)
            expect(isMusicFile('/a/b/song.opus')).toBe(true)
        })

        it('rejects unsupported extensions and invalid inputs', () => {
            expect(isMusicFile('/a/b/cover.jpg')).toBe(false)
            expect(isMusicFile('/a/b/lyrics.lrc')).toBe(false)
            expect(isMusicFile('/a/b/readme.txt')).toBe(false)
            expect(isMusicFile('/a/b/noext')).toBe(false)
            expect(isMusicFile('')).toBe(false)
            expect(isMusicFile(null as unknown as string)).toBe(false)
            expect(isMusicFile(undefined as unknown as string)).toBe(false)
        })
    })

    describe('buildFfmpegMetadataArgs', () => {
        it('maps supported ID3 fields, preserves special characters, and skips null/undefined', () => {
            const args = buildFfmpegMetadataArgs('/in/song.flac', '/out/song.flac', {
                title: 'Rock & Roll: "Live" (2024)',
                artist: 'AC/DC; feat. Bob',
                album: 'Best=Hits',
                year: '2024',
                genre: undefined,
                trackNumber: '3/12',
            })

            expect(args.slice(0, 12)).toEqual([
                '-y',
                '-hide_banner',
                '-loglevel',
                'error',
                '-i',
                '/in/song.flac',
                '-map',
                '0',
                '-c',
                'copy',
                '-map_metadata',
                '0',
            ])
            expect(args).toContain('title=Rock & Roll: "Live" (2024)')
            expect(args).toContain('artist=AC/DC; feat. Bob')
            expect(args).toContain('album=Best=Hits')
            expect(args).toContain('date=2024')
            expect(args).toContain('track=3/12')
            expect(args.some(a => a.startsWith('genre='))).toBe(false)
            expect(args).not.toContain('-movflags')
            expect(args[args.length - 1]).toBe('/out/song.flac')
        })

        it('adds -movflags +faststart for .mp4 and .m4a files', () => {
            const m4aArgs = buildFfmpegMetadataArgs('/in/track.m4a', '/out/track.m4a', { title: 'Test' })
            expect(m4aArgs.slice(-3)).toEqual(['-movflags', '+faststart', '/out/track.m4a'])

            const mp4Args = buildFfmpegMetadataArgs('/in/video.MP4', '/out/video.mp4', { title: '' })
            expect(mp4Args).toContain('title=')
            expect(mp4Args.slice(-3)).toEqual(['-movflags', '+faststart', '/out/video.mp4'])
        })

        it('skips all metadata flags when tags object is empty', () => {
            const args = buildFfmpegMetadataArgs('/in/a.ogg', '/out/a.ogg', {})
            expect(args).not.toContain('-metadata')
            expect(args[args.length - 1]).toBe('/out/a.ogg')
        })
    })
})
