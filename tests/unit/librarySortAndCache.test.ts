import { describe, it, expect, beforeEach } from 'vitest'
import type { Music } from '../../src/types/Music'
import {
    computePinyin,
    parseLibrarySort,
    parseYearNumber,
    sortMusicDocs,
} from '../../src/utils/pinyin'
import {
    clearAllLibraryCaches,
    dedupeLibraryPageFetch,
    dedupeRecommendationsFetch,
    getLibraryBucketCache,
    getRecommendationsCache,
    isPlaylistsCacheFresh,
    LIBRARY_LIST_CACHE_TTL_MS,
    markPlaylistsCacheFetched,
    PLAYLISTS_CACHE_TTL_MS,
    RECOMMENDATIONS_CACHE_TTL_MS,
    removeMusicFromLibraryCache,
    setLibraryBucketCache,
    setRecommendationsCache,
} from '../../src/static/utils/libraryCache'

const makeTrack = (overrides: Partial<Music> & { id: string }): Music => ({
    id: overrides.id,
    path: overrides.path ?? `/music/${overrides.id}.mp3`,
    title: overrides.title ?? overrides.id,
    artist: overrides.artist ?? 'Unknown',
    album: overrides.album ?? '',
    genre: overrides.genre ?? '',
    size: overrides.size ?? 1000,
    extraInfo: {},
    ...overrides,
})

describe('pinyin & library sort utilities', () => {
    it('parses valid sort modes and safely falls back to default', () => {
        expect(parseLibrarySort('default')).toBe('default')
        expect(parseLibrarySort('latest')).toBe('latest')
        expect(parseLibrarySort('pinyin')).toBe('pinyin')
        expect(parseLibrarySort('artist')).toBe('artist')
        expect(parseLibrarySort('year')).toBe('year')
        expect(parseLibrarySort(['pinyin', 'latest'])).toBe('pinyin')
        expect(parseLibrarySort('invalid')).toBe('default')
        expect(parseLibrarySort(undefined)).toBe('default')
    })

    it('computes normalized lowercase pinyin for Chinese and English text', () => {
        expect(computePinyin('晴天')).toBe('qingtian')
        expect(computePinyin('Hello World')).toBe('helloworld')
        expect(computePinyin('')).toBe('')
    })

    it('extracts 4-digit year numbers safely', () => {
        expect(parseYearNumber('2024')).toBe(2024)
        expect(parseYearNumber('2021-05-01')).toBe(2021)
        expect(parseYearNumber(1999)).toBe(1999)
        expect(parseYearNumber('')).toBe(0)
        expect(parseYearNumber('unknown')).toBe(0)
    })

    it('sorts tracks by latest using addedAt with mtimeMs fallback', () => {
        const docs = [
            makeTrack({ id: 'a', title: 'A', mtimeMs: 1000 }),
            makeTrack({ id: 'b', title: 'B', addedAt: 3000, mtimeMs: 500 }),
            makeTrack({ id: 'c', title: 'C', mtimeMs: 2000 }),
        ]
        expect(sortMusicDocs(docs, 'latest').map(d => d.id)).toEqual(['b', 'c', 'a'])
    })

    it('sorts tracks by pinyin ascending with empty titles last', () => {
        const docs = [
            makeTrack({ id: '1', title: '周杰伦' }),
            makeTrack({ id: '2', title: '安静' }),
            makeTrack({ id: '3', title: 'Beta' }),
            makeTrack({ id: '4', title: '' }),
        ]
        expect(sortMusicDocs(docs, 'pinyin').map(d => d.id)).toEqual(['2', '3', '1', '4'])
    })

    it('sorts tracks by artist pinyin then album then title', () => {
        const docs = [
            makeTrack({ id: '1', title: 'Song B', artist: '陈奕迅', album: 'U87' }),
            makeTrack({ id: '2', title: 'Song A', artist: '陈奕迅', album: 'U87' }),
            makeTrack({ id: '3', title: 'Song Z', artist: '阿肆', album: '预谋邂逅' }),
        ]
        expect(sortMusicDocs(docs, 'artist').map(d => d.id)).toEqual(['3', '2', '1'])
    })

    it('sorts tracks by year descending with missing years last', () => {
        const docs = [
            makeTrack({ id: '1', title: 'Old', year: '1998' }),
            makeTrack({ id: '2', title: 'None', year: '' }),
            makeTrack({ id: '3', title: 'New', year: '2025-03' }),
        ]
        expect(sortMusicDocs(docs, 'year').map(d => d.id)).toEqual(['3', '1', '2'])
    })
})

describe('web libraryCache', () => {
    beforeEach(() => {
        clearAllLibraryCaches()
    })

    it('stores per-sort buckets, checks TTL freshness, and invalidates on refreshKey change', () => {
        const track = makeTrack({ id: 't1', title: 'Track 1' })
        setLibraryBucketCache('pinyin', {
            list: [track],
            curPage: 0,
            loadedPages: [0],
            hasMore: true,
            refreshKey: 1,
            fetchedAt: 1000,
        })

        const freshHit = getLibraryBucketCache('pinyin', 1, 1000 + LIBRARY_LIST_CACHE_TTL_MS - 1)
        expect(freshHit?.fresh).toBe(true)
        expect(freshHit?.entry.list).toHaveLength(1)

        const staleHit = getLibraryBucketCache('pinyin', 1, 1000 + LIBRARY_LIST_CACHE_TTL_MS + 1)
        expect(staleHit?.fresh).toBe(false)

        expect(getLibraryBucketCache('default', 1, 1000)).toBeNull()
        expect(getLibraryBucketCache('pinyin', 2, 1000)).toBeNull()
    })

    it('removes deleted music across all cached sort buckets', () => {
        const t1 = makeTrack({ id: 't1' })
        const t2 = makeTrack({ id: 't2' })
        setLibraryBucketCache('default', {
            list: [t1, t2],
            curPage: 0,
            loadedPages: [0],
            hasMore: false,
            refreshKey: 0,
            fetchedAt: 100,
        })
        setLibraryBucketCache('latest', {
            list: [t2, t1],
            curPage: 0,
            loadedPages: [0],
            hasMore: false,
            refreshKey: 0,
            fetchedAt: 100,
        })

        removeMusicFromLibraryCache('t1')
        expect(getLibraryBucketCache('default', 0, 100)?.entry.list.map(t => t.id)).toEqual(['t2'])
        expect(getLibraryBucketCache('latest', 0, 100)?.entry.list.map(t => t.id)).toEqual(['t2'])
    })

    it('deduplicates concurrent page and recommendation fetches', async () => {
        let calls = 0
        const fetchFn = async () => {
            calls += 1
            await Promise.resolve()
            return [makeTrack({ id: 'x' })]
        }
        const [a, b] = await Promise.all([
            dedupeLibraryPageFetch('0:default:0', fetchFn),
            dedupeLibraryPageFetch('0:default:0', fetchFn),
        ])
        expect(calls).toBe(1)
        expect(a).toEqual(b)

        let recCalls = 0
        const recFn = async () => {
            recCalls += 1
            await Promise.resolve()
            const entry = { recommendations: [], pinned: [], refreshKey: 0, fetchedAt: 500 }
            setRecommendationsCache(entry)
            return entry
        }
        await Promise.all([
            dedupeRecommendationsFetch(recFn),
            dedupeRecommendationsFetch(recFn),
        ])
        expect(recCalls).toBe(1)
        expect(getRecommendationsCache(0, 500 + RECOMMENDATIONS_CACHE_TTL_MS - 1)?.fresh).toBe(true)

        markPlaylistsCacheFetched(0, 200)
        expect(isPlaylistsCacheFresh(0, 200 + PLAYLISTS_CACHE_TTL_MS - 1)).toBe(true)
        expect(isPlaylistsCacheFresh(0, 200 + PLAYLISTS_CACHE_TTL_MS + 1)).toBe(false)
        expect(isPlaylistsCacheFresh(1, 200)).toBe(false)
    })
})
