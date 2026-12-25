import type { Music } from '../../types/Music'
import type { PlayEvent, StatsOverview, StatsRange, StatsTrendPoint } from '../../types/analytics'
import { computeStreaks, filterEventsByRange, shiftDateKey } from './dateRange'
import { buildDailyTrendSeries, buildMonthlyTrendSeries } from './trends'

export function computeStatsOverview(
    allEvents: PlayEvent[],
    musicMap: Map<string, Music>,
    range: StatsRange,
    todayLocalDate: string
): StatsOverview {
    const events = filterEventsByRange(allEvents, range, todayLocalDate)
    let totalPlayedMs = 0
    let effectivePlays = 0
    let completionSum = 0
    let completionCount = 0

    const songSet = new Set<string>()
    const artistSet = new Set<string>()
    const albumSet = new Set<string>()
    const activeDateSet = new Set<string>()
    const hourDistribution = new Array<number>(24).fill(0)
    const weekdayDistribution = new Array<number>(7).fill(0)

    for (const ev of events) {
        totalPlayedMs += ev.playedMs
        if (ev.isEffectivePlay) effectivePlays += 1
        if (typeof ev.completionRate === 'number' && Number.isFinite(ev.completionRate)) {
            completionSum += ev.completionRate
            completionCount += 1
        }
        songSet.add(ev.musicId)
        activeDateSet.add(ev.localDate)

        const music = musicMap.get(ev.musicId)
        if (music?.artist) artistSet.add(music.artist)
        const albumKey = ev.albumId || music?.albumId || music?.album
        if (albumKey) albumSet.add(albumKey)

        if (ev.localHour >= 0 && ev.localHour < 24) {
            hourDistribution[ev.localHour] += ev.playedMs
        }
        if (ev.localWeekday >= 0 && ev.localWeekday < 7) {
            weekdayDistribution[ev.localWeekday] += ev.playedMs
        }
    }

    let peakHour: number | null = null
    let peakHourMs = 0
    for (let h = 0; h < 24; h += 1) {
        if (hourDistribution[h] > peakHourMs) {
            peakHourMs = hourDistribution[h]
            peakHour = h
        }
    }

    const { currentStreakDays, longestStreakDays } = computeStreaks(
        Array.from(activeDateSet),
        todayLocalDate
    )

    let trendSeries: StatsTrendPoint[] = []
    if (range === '7d') {
        trendSeries = buildDailyTrendSeries(events, shiftDateKey(todayLocalDate, -6), todayLocalDate)
    } else if (range === '30d') {
        trendSeries = buildDailyTrendSeries(events, shiftDateKey(todayLocalDate, -29), todayLocalDate)
    } else if (range === 'month') {
        const monthStart = `${todayLocalDate.slice(0, 7)}-01`
        trendSeries = buildDailyTrendSeries(events, monthStart, todayLocalDate)
    } else if (range === 'year') {
        trendSeries = buildMonthlyTrendSeries(events, todayLocalDate.slice(0, 4))
    } else {
        trendSeries = buildMonthlyTrendSeries(events)
    }

    return {
        range,
        totalPlayedMs,
        effectivePlays,
        totalSessions: events.length,
        uniqueSongs: songSet.size,
        uniqueArtists: artistSet.size,
        uniqueAlbums: albumSet.size,
        activeDays: activeDateSet.size,
        currentStreakDays,
        longestStreakDays,
        avgCompletionRate: completionCount > 0 ? Number((completionSum / completionCount).toFixed(4)) : 0,
        peakHour,
        trendSeries,
        hourDistribution,
        weekdayDistribution,
    }
}
