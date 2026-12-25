import { describe, it, expect } from 'vitest'
import {
    computeArtistId,
    parseArtistMetadata,
    sanitizeTagText,
    splitArtistNames,
} from '../../src/utils/artistParser'
import { resolveAlbumArtistSummary } from '../../src/utils/album'
import { artistCoverFetcher, detectImageExtension } from '../../src/utils/artistCoverProvider'
import type { Music } from '../../src/types/Music'

describe('artistParser & cover rules', () => {
    it('repairs GBK/GB18030 Latin-1 mojibake and strips control chars', () => {
        // GBK bytes for "周杰伦" = D6 DC BD DC C2 D7 -> interpreted as Latin-1
        const gbkMojibake = Buffer.from([0xD6, 0xDC, 0xBD, 0xDC, 0xC2, 0xD7]).toString('latin1')
        const repaired = sanitizeTagText(`${gbkMojibake}\u0000  `)
        expect(repaired.value).toBe('周杰伦')
        expect(repaired.repaired).toBe(true)
        expect(repaired.suspicious).toBe(false)

        // GBK bytes for "林俊杰" = C1 D6 BF A1 BD DC
        const jjMojibake = Buffer.from([0xC1, 0xD6, 0xBF, 0xA1, 0xBD, 0xDC]).toString('latin1')
        const jjRepaired = sanitizeTagText(jjMojibake)
        expect(jjRepaired.value).toBe('林俊杰')
        expect(jjRepaired.repaired).toBe(true)
    })

    it('preserves valid European diacritics and flags replacement chars', () => {
        for (const name of ['Céline Dion', 'Björk', 'Sigur Rós', 'Tiësto']) {
            const res = sanitizeTagText(name)
            expect(res.value).toBe(name)
            expect(res.repaired).toBe(false)
            expect(res.suspicious).toBe(false)
        }

        const broken = sanitizeTagText('未知\uFFFD\uFFFD')
        expect(broken.suspicious).toBe(true)
    })

    it('splits collaborations while protecting whitelisted bands', () => {
        expect(splitArtistNames('周杰伦/费玉清')).toEqual(['周杰伦', '费玉清'])
        expect(splitArtistNames('周杰伦 feat. 梁心颐')).toEqual(['周杰伦', '梁心颐'])
        expect(splitArtistNames('周杰伦 (ft. 袁咏琳)')).toEqual(['周杰伦', '袁咏琳'])
        expect(splitArtistNames('陈奕迅、王菲')).toEqual(['陈奕迅', '王菲'])
        expect(splitArtistNames('Daft Punk & Pharrell Williams')).toEqual(['Daft Punk', 'Pharrell Williams'])

        // Whitelist protection
        expect(splitArtistNames('AC/DC')).toEqual(['AC/DC'])
        expect(splitArtistNames('Simon & Garfunkel')).toEqual(['Simon & Garfunkel'])
        expect(splitArtistNames('AC/DC feat. Slash')).toEqual(['AC/DC', 'Slash'])
        expect(splitArtistNames('Earth, Wind & Fire')).toEqual(['Earth, Wind & Fire'])
        expect(splitArtistNames('Florence + The Machine')).toEqual(['Florence + The Machine'])
    })

    it('splits CJK-adjacent ampersands without breaking English bands', () => {
        expect(splitArtistNames('周杰伦&袁咏琳&邱凯伟')).toEqual(['周杰伦', '袁咏琳', '邱凯伟'])
        expect(splitArtistNames('周杰伦&张惠妹')).toEqual(['周杰伦', '张惠妹'])
        expect(splitArtistNames('周杰伦&A-Lin')).toEqual(['周杰伦', 'A-Lin'])
        expect(splitArtistNames('R&B')).toEqual(['R&B'])
        expect(splitArtistNames('Simon & Garfunkel')).toEqual(['Simon & Garfunkel'])
    })

    it('handles compilations, unknown, aliases, and suspicious mojibake in parseArtistMetadata', () => {
        const comp = parseArtistMetadata({ artist: '周杰伦', albumArtist: 'Various Artists' })
        expect(comp.isCompilation).toBe(true)
        expect(comp.albumArtistName).toBe('群星')
        expect(comp.artistNames).toEqual(['周杰伦'])

        const vaOnly = parseArtistMetadata({ artist: 'V.A.' })
        expect(vaOnly.isCompilation).toBe(true)
        expect(vaOnly.displayArtist).toBe('群星')
        expect(vaOnly.artistNames).toEqual([])

        const aliases = new Map<string, string>([['jay chou', '周杰伦']])
        const aliased = parseArtistMetadata({ artist: 'Jay Chou / 费玉清' }, { aliases })
        expect(aliased.artistNames).toEqual(['周杰伦', '费玉清'])

        const bad = parseArtistMetadata({ artist: '\uFFFD\uFFFD\uFFFD' })
        expect(bad.artistNames).toEqual([])
        expect(bad.metaIssues).toContain('mojibake_artist')
    })

    it('resolveAlbumArtistSummary detects compilation when >= 3 primary artists have no majority', () => {
        const makeTrack = (id: string, artist: string, albumArtist?: string): Music => ({
            id,
            path: `/music/ost/${id}.mp3`,
            title: `Song ${id}`,
            artist,
            artists: splitArtistNames(artist),
            artistIds: splitArtistNames(artist).map(computeArtistId),
            ...(albumArtist ? { albumArtist } : {}),
            album: 'OST 2026',
            genre: 'Pop',
            size: 1000,
            extraInfo: {},
        })

        const ost = resolveAlbumArtistSummary([
            makeTrack('1', '周杰伦'),
            makeTrack('2', '林俊杰'),
            makeTrack('3', '陈奕迅'),
            makeTrack('4', '王菲'),
        ])
        expect(ost.isCompilation).toBe(true)
        expect(ost.artist).toBe('群星')
        expect(ost.artistIds).toEqual([])

        const soloWithGuest = resolveAlbumArtistSummary([
            makeTrack('1', '周杰伦'),
            makeTrack('2', '周杰伦/费玉清'),
            makeTrack('3', '周杰伦 feat. 梁心颐'),
            makeTrack('4', '林俊杰'),
        ])
        expect(soloWithGuest.isCompilation).toBe(false)
        expect(soloWithGuest.artist).toBe('周杰伦')
        expect(soloWithGuest.artistIds).toEqual([computeArtistId('周杰伦')])
    })

    it('artistCoverProvider validates magic bytes and respects manual/cooldown rules', () => {
        expect(detectImageExtension(Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('.jpg')
        expect(detectImageExtension(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('.png')
        expect(detectImageExtension(Buffer.from('<html>error</html>'))).toBeNull()

        expect(artistCoverFetcher.shouldFetch({
            artistId: 'a1', name: 'Test', pinyin: 'test', coverSource: 'manual', cover: 'x.jpg',
        })).toBe(false)
        expect(artistCoverFetcher.shouldFetch({
            artistId: 'a2', name: 'Test2', pinyin: 'test2', coverSource: 'none', coverMissAt: Date.now(),
        }, false)).toBe(false)
        expect(artistCoverFetcher.shouldFetch({
            artistId: 'a2', name: 'Test2', pinyin: 'test2', coverSource: 'none', coverMissAt: Date.now(),
        }, true)).toBe(true)
    })
})
