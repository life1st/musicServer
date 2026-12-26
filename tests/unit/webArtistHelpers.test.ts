import { describe, expect, it } from 'vitest'
import {
    filterAndRankMergeTargets,
    filterWebArtists,
    formatWebMergeError,
    getArtistAvatarColor,
    getArtistMonogram,
    shuffleList,
    type WebArtistItem,
} from '../../src/static/utils/artistHelpers'

describe('web artistHelpers', () => {
    it('computes monogram and deterministic avatar color', () => {
        expect(getArtistMonogram('周杰伦')).toBe('周')
        expect(getArtistMonogram('Jay Chou')).toBe('JC')
        expect(getArtistMonogram('Adele')).toBe('AD')
        expect(getArtistMonogram('')).toBe('?')
        expect(getArtistAvatarColor('周杰伦')).toBe(getArtistAvatarColor('周杰伦'))
    })

    it('filters artists by name, pinyin, and aliases', () => {
        const list: WebArtistItem[] = [
            { artistId: '1', name: '周杰伦', pinyin: 'zhoujielun', aliases: ['Jay Chou'] },
            { artistId: '2', name: '陈奕迅', pinyin: 'chenyixun' },
        ]
        expect(filterWebArtists(list, 'jay').map(a => a.artistId)).toEqual(['1'])
        expect(filterWebArtists(list, 'chenyi').map(a => a.artistId)).toEqual(['2'])
        expect(filterWebArtists(list, '').length).toBe(2)
    })

    it('ranks similar merge targets first and excludes source artist', () => {
        const source: WebArtistItem = { artistId: 's', name: 'Jay Chou', songCount: 2 }
        const list: WebArtistItem[] = [
            source,
            { artistId: 'jj', name: '林俊杰', songCount: 50 },
            { artistId: 'jay', name: '周杰伦', songCount: 30, aliases: ['Jay Chou'] },
        ]
        const res = filterAndRankMergeTargets(list, source, '')
        expect(res.map(r => r.artist.artistId)).toEqual(['jay', 'jj'])
        expect(res[0].similar).toBe(true)
        expect(res[1].similar).toBe(false)
    })

    it('formats 409 busy merge errors with artist name and ETA', () => {
        expect(
            formatWebMergeError(409, {
                error: 'busy',
                estimatedRemainingSeconds: 12,
                current: { kind: 'merge_artists', summary: { sourceName: 'Jay Chou' } },
            }),
        ).toBe('Jay Chou合并中，请等待约12秒后重试')

        expect(
            formatWebMergeError(409, {
                error: 'busy',
                estimatedRemainingMs: 95000,
            }),
        ).toBe('当前有曲库任务进行中，请等待约2分钟后重试')
    })

    it('shuffles list without mutating original array', () => {
        const orig = [1, 2, 3, 4, 5]
        let seed = 0.2
        const rng = () => {
            seed = (seed + 0.37) % 1
            return seed
        }
        const out = shuffleList(orig, rng)
        expect(orig).toEqual([1, 2, 3, 4, 5])
        expect([...out].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5])
        expect(out).not.toEqual(orig)
    })
})
