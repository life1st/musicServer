import { describe, it, expect } from 'vitest'
import {
    computePeriodReport,
    computeStatsOverview,
    computeStreaks,
    computeTopStats,
    listAvailablePeriods,
} from '../../src/utils/stats'
import type { Music } from '../../src/types/Music'
import type { PlayEvent } from '../../src/types/analytics'

function makeMusic(id: string, title: string, artist: string, album: string, albumId: string): Music {
    return {
        id,
        title,
        artist,
        album,
        albumId,
        filePath: `/music/${id}.flac`,
        ext: '.flac',
        duration: 240,
        trackNumber: '1',
    } as unknown as Music
}

function makeEvent(overrides: Partial<PlayEvent> & { id: string; musicId: string; localDate: string }): PlayEvent {
    return {
        userId: 'default',
        clientEventId: overrides.id,
        albumId: 'alb1',
        startedAt: 1700000000000,
        endedAt: 1700000200000,
        timezoneOffsetMin: 480,
        localHour: 23,
        localWeekday: 5,
        playedMs: 200_000,
        trackDurationMs: 240_000,
        completionRate: 0.9,
        isEffectivePlay: true,
        isQuickSkip: false,
        endReason: 'completed',
        sourceType: 'home',
        clientType: 'android',
        isOfflinePlay: false,
        createdAt: 1700000200000,
        ...overrides,
    }
}

const m1 = makeMusic('m1', 'Song A', 'Artist 1', 'Album 1', 'alb1')
const m2 = makeMusic('m2', 'Song B', 'Artist 1', 'Album 1', 'alb1')
const m3 = makeMusic('m3', 'Song C', 'Artist 2', 'Album 2', 'alb2')
const musicMap = new Map<string, Music>([
    [m1.id, m1],
    [m2.id, m2],
    [m3.id, m3],
])

const events: PlayEvent[] = [
    makeEvent({ id: 'e1', musicId: 'm1', albumId: 'alb1', localDate: '2026-12-18', localHour: 23, playedMs: 240_000 }),
    makeEvent({ id: 'e2', musicId: 'm1', albumId: 'alb1', localDate: '2026-12-19', localHour: 23, playedMs: 240_000 }),
    makeEvent({ id: 'e3', musicId: 'm2', albumId: 'alb1', localDate: '2026-12-20', localHour: 22, playedMs: 180_000 }),
    makeEvent({ id: 'e4', musicId: 'm3', albumId: 'alb2', localDate: '2026-12-20', localHour: 8, playedMs: 120_000 }),
    makeEvent({ id: 'e5', musicId: 'm3', albumId: 'alb2', localDate: '2026-11-10', localHour: 14, playedMs: 200_000 }),
]

describe('stats utils', () => {
    it('calculates current and longest streaks', () => {
        const streak = computeStreaks(['2026-12-18', '2026-12-19', '2026-12-20', '2026-11-10'], '2026-12-20')
        expect(streak.currentStreakDays).toBe(3)
        expect(streak.longestStreakDays).toBe(3)
    })

    it('computes overview metrics for 7d and all ranges', () => {
        const ov7 = computeStatsOverview(events, musicMap, '7d', '2026-12-20')
        expect(ov7.effectivePlays).toBe(4)
        expect(ov7.totalPlayedMs).toBe(780_000)
        expect(ov7.uniqueSongs).toBe(3)
        expect(ov7.uniqueArtists).toBe(2)
        expect(ov7.uniqueAlbums).toBe(2)
        expect(ov7.activeDays).toBe(3)
        expect(ov7.currentStreakDays).toBe(3)
        expect(ov7.peakHour).toBe(23)
        expect(ov7.trendSeries).toHaveLength(7)
        expect(ov7.hourDistribution).toHaveLength(24)
        expect(ov7.hourDistribution[23]).toBe(480_000)

        const ovAll = computeStatsOverview(events, musicMap, 'all', '2026-12-20')
        expect(ovAll.effectivePlays).toBe(5)
        expect(ovAll.totalPlayedMs).toBe(980_000)
    })

    it('computes top stats for songs, artists, and albums', () => {
        const topSongs = computeTopStats(events, musicMap, 'songs', 10)
        expect(topSongs).toHaveLength(3)
        expect(topSongs[0].kind).toBe('songs')
        if (topSongs[0].kind === 'songs') {
            expect(topSongs[0].musicId).toBe('m1')
            expect(topSongs[0].playCount).toBe(2)
        }

        const topArtists = computeTopStats(events, musicMap, 'artists', 10)
        expect(topArtists[0].kind).toBe('artists')
        if (topArtists[0].kind === 'artists') {
            expect(topArtists[0].artist).toBe('Artist 1')
            expect(topArtists[0].playedMs).toBe(660_000)
        }

        const topAlbums = computeTopStats(events, musicMap, 'albums', 10)
        expect(topAlbums[0].kind).toBe('albums')
        if (topAlbums[0].kind === 'albums') {
            expect(topAlbums[0].albumId).toBe('alb1')
            expect(topAlbums[0].uniqueSongs).toBe(2)
        }
    })

    it('attributes multi-artist collaborations to each split artist', () => {
        const collabMap = new Map<string, Music>([
            ['m1', {
                id: 'm1',
                path: '/m1.mp3',
                title: '千里之外',
                artist: '周杰伦 / 费玉清',
                artists: ['周杰伦', '费玉清'],
                album: '依然范特西',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            }],
        ])
        const top = computeTopStats([
            {
                id: 'e1',
                userId: 'u1',
                clientEventId: 'c1',
                musicId: 'm1',
                startedAt: 1000,
                endedAt: 181000,
                timezoneOffsetMin: -480,
                playedMs: 180000,
                trackDurationMs: 200000,
                completionRate: 0.9,
                localDate: '2026-12-20',
                localHour: 20,
                localWeekday: 0,
                isEffectivePlay: true,
                isQuickSkip: false,
                endReason: 'completed',
                sourceType: 'artist',
                clientType: 'web',
                isOfflinePlay: false,
                createdAt: 181000,
            },
        ], collabMap, 'artists', 10)
        expect(top).toHaveLength(2)
        expect(top.map(t => (t as { artist: string }).artist).sort()).toEqual(['周杰伦', '费玉清'])
    })

    it('computes month and year period reports, persona tags, and available periods', () => {
        const decReport = computePeriodReport(events, musicMap, 'month', '2026-12')
        expect(decReport.effectivePlays).toBe(4)
        expect(decReport.peakHour).toBe(23)
        expect(decReport.peakDay?.localDate).toBe('2026-12-20')
        expect(decReport.trendSeries).toHaveLength(31)
        expect(decReport.personaTags).toContain('深夜静听党')
        expect(decReport.personaTags).toContain('全曲听完派')

        const yearReport = computePeriodReport(events, musicMap, 'year', '2026')
        expect(yearReport.effectivePlays).toBe(5)
        expect(yearReport.trendSeries).toHaveLength(12)

        const periods = listAvailablePeriods(events, '2026-12-20')
        expect(periods.months).toEqual(['2026-12', '2026-11'])
        expect(periods.years).toEqual(['2026'])
    })
})
