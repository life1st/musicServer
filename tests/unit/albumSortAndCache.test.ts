import { describe, it, expect, beforeEach } from 'vitest'
import type { Album } from '../../src/types/Album'
import type { Music } from '../../src/types/Music'
import { parseAlbumSort, sortAlbumDocs } from '../../src/utils/pinyin'
import {
    ALBUM_LIST_CACHE_TTL_MS,
    dedupeAlbumPageFetch,
    getAlbumBucketCache,
    invalidateAlbumListCache,
    setAlbumBucketCache,
} from '../../src/static/utils/albumCache'
import {
    computeLatestAlbumTimestamps,
    resolveAlbumLatestTrackTimestamp,
} from '../../scripts/backfillAlbumMeta'

const makeAlbum = (overrides: Partial<Album> & { albumId: string }): Album => ({
    albumId: overrides.albumId,
    name: overrides.name ?? overrides.albumId,
    artist: overrides.artist ?? 'Unknown',
    musicIds: overrides.musicIds ?? [],
    ...overrides,
})

const makeTrack = (overrides: Partial<Music> & { id: string }): Music => ({
    id: overrides.id,
    path: `/music/${overrides.id}.mp3`,
    title: overrides.title ?? overrides.id,
    artist: overrides.artist ?? 'Unknown',
    album: overrides.album ?? '',
    genre: '',
    size: 1000,
    extraInfo: {},
    ...overrides,
})

describe('album sort & backfill helpers', () => {
    it('parses valid album sort modes and falls back to default', () => {
        expect(parseAlbumSort('default')).toBe('default')
        expect(parseAlbumSort('latest')).toBe('latest')
        expect(parseAlbumSort('pinyin')).toBe('pinyin')
        expect(parseAlbumSort('artist')).toBe('artist')
        expect(parseAlbumSort('year')).toBe('year')
        expect(parseAlbumSort('bad')).toBe('default')
    })

    it('sorts albums by latest, pinyin, artist, and year', () => {
        const albums = [
            makeAlbum({ albumId: 'a1', name: '叶惠美', artist: '周杰伦', year: '2003', addedAt: 1000 }),
            makeAlbum({ albumId: 'a2', name: '八度空间', artist: '周杰伦', year: '2002', addedAt: 3000 }),
            makeAlbum({ albumId: 'a3', name: '预谋邂逅', artist: '阿肆', year: '2013', addedAt: 2000 }),
            makeAlbum({ albumId: 'a4', name: '', artist: '', year: '' }),
        ]
        expect(sortAlbumDocs(albums, 'latest').map(a => a.albumId)).toEqual(['a2', 'a3', 'a1', 'a4'])
        expect(sortAlbumDocs(albums, 'pinyin').map(a => a.albumId)).toEqual(['a2', 'a1', 'a3', 'a4'])
        expect(sortAlbumDocs(albums, 'artist').map(a => a.albumId)).toEqual(['a3', 'a1', 'a2', 'a4'])
        expect(sortAlbumDocs(albums, 'year').map(a => a.albumId)).toEqual(['a3', 'a1', 'a2', 'a4'])
    })

    it('computes latest track timestamp per album for backfill script', () => {
        const tracks = [
            makeTrack({ id: 't1', albumId: 'alb1', mtimeMs: 1000 }),
            makeTrack({ id: 't2', albumId: 'alb1', addedAt: 5000, mtimeMs: 2000 }),
            makeTrack({ id: 't3', albumId: 'alb2', mtimeMs: 3000 }),
        ]
        const index = computeLatestAlbumTimestamps(tracks)
        expect(resolveAlbumLatestTrackTimestamp(makeAlbum({ albumId: 'alb1', musicIds: ['t1', 't2'] }), index)).toBe(5000)
        expect(resolveAlbumLatestTrackTimestamp(makeAlbum({ albumId: 'alb2', musicIds: ['t3'] }), index)).toBe(3000)
        expect(resolveAlbumLatestTrackTimestamp(makeAlbum({ albumId: 'alb3', musicIds: [] }), index)).toBe(0)
    })
})

describe('web albumCache', () => {
    beforeEach(() => {
        invalidateAlbumListCache()
    })

    it('caches per sort bucket, checks TTL, invalidates on refreshKey, and dedupes fetches', async () => {
        const alb = makeAlbum({ albumId: 'a1', name: 'Album 1' })
        setAlbumBucketCache('year', {
            list: [alb],
            curPage: 0,
            loadedPages: [0],
            hasMore: true,
            refreshKey: 1,
            fetchedAt: 1000,
        })

        expect(getAlbumBucketCache('year', 1, 1000 + ALBUM_LIST_CACHE_TTL_MS - 1)?.fresh).toBe(true)
        expect(getAlbumBucketCache('year', 1, 1000 + ALBUM_LIST_CACHE_TTL_MS + 1)?.fresh).toBe(false)
        expect(getAlbumBucketCache('year', 2, 1000)).toBeNull()

        let calls = 0
        const fn = async () => {
            calls += 1
            await Promise.resolve()
            return [alb]
        }
        const [r1, r2] = await Promise.all([
            dedupeAlbumPageFetch('k1', fn),
            dedupeAlbumPageFetch('k1', fn),
        ])
        expect(calls).toBe(1)
        expect(r1).toEqual(r2)
    })
})
