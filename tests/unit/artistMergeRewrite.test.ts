import { describe, expect, it } from 'vitest'
import {
    buildSourceArtistKeySet,
    computeTrackArtistRewrite,
    rewriteArtistCreditString,
} from '../../src/utils/artists/mergeRewrite'
import { buildFfmpegMetadataArgs } from '../../src/utils/file'

describe('artist merge rewrite helpers', () => {
    it('builds normalized key set from source name and aliases', () => {
        const keys = buildSourceArtistKeySet('Jay Chou', ['周董', 'JAY CHOU', ''])
        expect(keys.has('jay chou')).toBe(true)
        expect(keys.has('周董')).toBe(true)
        expect(keys.size).toBe(2)
    })

    it('rewrites single artist credit and skips unchanged values', () => {
        const keys = buildSourceArtistKeySet('Jay Chou')
        expect(rewriteArtistCreditString('Jay Chou', keys, '周杰伦')).toEqual({
            changed: true,
            value: '周杰伦',
        })
        expect(rewriteArtistCreditString('林俊杰', keys, '周杰伦')).toEqual({
            changed: false,
            value: '林俊杰',
        })
        expect(rewriteArtistCreditString('周杰伦', keys, '周杰伦')).toEqual({
            changed: false,
            value: '周杰伦',
        })
    })

    it('preserves collaborating artists and deduplicates when target is already present', () => {
        const keys = buildSourceArtistKeySet('Jay Chou', ['周董'])
        expect(rewriteArtistCreditString('Jay Chou / 费玉清', keys, '周杰伦')).toEqual({
            changed: true,
            value: '周杰伦 / 费玉清',
        })
        expect(rewriteArtistCreditString('周杰伦 / Jay Chou / 费玉清', keys, '周杰伦')).toEqual({
            changed: true,
            value: '周杰伦 / 费玉清',
        })
        expect(rewriteArtistCreditString('周董 & 梁心颐', keys, '周杰伦')).toEqual({
            changed: true,
            value: '周杰伦 / 梁心颐',
        })
    })

    it('computes track rewrite plan for both artist and albumArtist independently', () => {
        const keys = buildSourceArtistKeySet('Jay Chou')
        expect(
            computeTrackArtistRewrite(
                { artist: 'Jay Chou / 温岚', albumArtist: 'Jay Chou' },
                keys,
                '周杰伦',
            ),
        ).toEqual({
            changed: true,
            nextArtist: '周杰伦 / 温岚',
            nextAlbumArtist: '周杰伦',
        })

        expect(
            computeTrackArtistRewrite(
                { artist: '林俊杰', albumArtist: 'Jay Chou' },
                keys,
                '周杰伦',
            ),
        ).toEqual({
            changed: true,
            nextAlbumArtist: '周杰伦',
        })

        expect(
            computeTrackArtistRewrite(
                { artist: '林俊杰', albumArtist: '林俊杰' },
                keys,
                '周杰伦',
            ),
        ).toEqual({ changed: false })
    })

    it('maps performerInfo to album_artist in ffmpeg metadata args', () => {
        const args = buildFfmpegMetadataArgs('/tmp/a.flac', '/tmp/a.tmp.flac', {
            artist: '周杰伦 / 费玉清',
            performerInfo: '周杰伦',
        })
        expect(args).toContain('artist=周杰伦 / 费玉清')
        expect(args).toContain('album_artist=周杰伦')
    })
})
