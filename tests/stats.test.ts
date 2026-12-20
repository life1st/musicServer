import assert from 'assert'
import {
    computePeriodReport,
    computeStatsOverview,
    computeStreaks,
    computeTopStats,
    listAvailablePeriods,
} from '../src/utils/stats'
import type { Music } from '../src/types/Music'
import type { PlayEvent } from '../src/types/analytics'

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

// 1. Streak calculation
{
    const streak = computeStreaks(['2026-12-18', '2026-12-19', '2026-12-20', '2026-11-10'], '2026-12-20')
    assert.strictEqual(streak.currentStreakDays, 3)
    assert.strictEqual(streak.longestStreakDays, 3)
}

// 2. Stats overview (7d vs all)
{
    const ov7 = computeStatsOverview(events, musicMap, '7d', '2026-12-20')
    assert.strictEqual(ov7.effectivePlays, 4)
    assert.strictEqual(ov7.totalPlayedMs, 780_000)
    assert.strictEqual(ov7.uniqueSongs, 3)
    assert.strictEqual(ov7.uniqueArtists, 2)
    assert.strictEqual(ov7.uniqueAlbums, 2)
    assert.strictEqual(ov7.activeDays, 3)
    assert.strictEqual(ov7.currentStreakDays, 3)
    assert.strictEqual(ov7.peakHour, 23)
    assert.strictEqual(ov7.trendSeries.length, 7)
    assert.strictEqual(ov7.hourDistribution.length, 24)
    assert.strictEqual(ov7.hourDistribution[23], 480_000)

    const ovAll = computeStatsOverview(events, musicMap, 'all', '2026-12-20')
    assert.strictEqual(ovAll.effectivePlays, 5)
    assert.strictEqual(ovAll.totalPlayedMs, 980_000)
}

// 3. Top stats (songs / artists / albums)
{
    const topSongs = computeTopStats(events, musicMap, 'songs', 10)
    assert.strictEqual(topSongs.length, 3)
    assert.strictEqual(topSongs[0].kind, 'songs')
    if (topSongs[0].kind === 'songs') {
        assert.strictEqual(topSongs[0].musicId, 'm1')
        assert.strictEqual(topSongs[0].playCount, 2)
    }

    const topArtists = computeTopStats(events, musicMap, 'artists', 10)
    assert.strictEqual(topArtists[0].kind, 'artists')
    if (topArtists[0].kind === 'artists') {
        assert.strictEqual(topArtists[0].artist, 'Artist 1')
        assert.strictEqual(topArtists[0].playedMs, 660_000)
    }

    const topAlbums = computeTopStats(events, musicMap, 'albums', 10)
    assert.strictEqual(topAlbums[0].kind, 'albums')
    if (topAlbums[0].kind === 'albums') {
        assert.strictEqual(topAlbums[0].albumId, 'alb1')
        assert.strictEqual(topAlbums[0].uniqueSongs, 2)
    }
}

// 4. Period report (month & year) + persona tags + available periods
{
    const decReport = computePeriodReport(events, musicMap, 'month', '2026-12')
    assert.strictEqual(decReport.effectivePlays, 4)
    assert.strictEqual(decReport.peakHour, 23)
    assert.strictEqual(decReport.peakDay?.localDate, '2026-12-20')
    assert.strictEqual(decReport.trendSeries.length, 31)
    assert.ok(decReport.personaTags.includes('深夜静听党'))
    assert.ok(decReport.personaTags.includes('全曲听完派'))

    const yearReport = computePeriodReport(events, musicMap, 'year', '2026')
    assert.strictEqual(yearReport.effectivePlays, 5)
    assert.strictEqual(yearReport.trendSeries.length, 12)

    const periods = listAvailablePeriods(events, '2026-12-20')
    assert.deepStrictEqual(periods.months, ['2026-12', '2026-11'])
    assert.deepStrictEqual(periods.years, ['2026'])
}

console.log('✓ stats tests passed')
