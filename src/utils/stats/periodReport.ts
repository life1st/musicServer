import type { Music } from '../../types/Music'
import type {
    PeriodReportSummary,
    PeriodReportType,
    PlayEvent,
    StatsTrendPoint,
    TopStatsAlbumItem,
    TopStatsArtistItem,
    TopStatsSongItem,
} from '../../types/analytics'
import { computeStreaks, filterEventsByPeriod } from './dateRange'
import { computeTopStats } from './topStats'
import { buildDailyTrendSeries, buildMonthlyTrendSeries } from './trends'

export function computePeriodReport(
    allEvents: PlayEvent[],
    musicMap: Map<string, Music>,
    periodType: PeriodReportType,
    periodKey: string
): PeriodReportSummary {
    const events = filterEventsByPeriod(allEvents, periodType, periodKey)
    let totalPlayedMs = 0
    let effectivePlays = 0
    let completionSum = 0
    let completionCount = 0

    const songSet = new Set<string>()
    const artistSet = new Set<string>()
    const dayMap = new Map<string, { playedMs: number; effectivePlays: number }>()
    const hourDist = new Array<number>(24).fill(0)

    for (const ev of events) {
        totalPlayedMs += ev.playedMs
        if (ev.isEffectivePlay) effectivePlays += 1
        if (typeof ev.completionRate === 'number' && Number.isFinite(ev.completionRate)) {
            completionSum += ev.completionRate
            completionCount += 1
        }
        songSet.add(ev.musicId)
        const music = musicMap.get(ev.musicId)
        if (music?.artist) artistSet.add(music.artist)

        const day = dayMap.get(ev.localDate) ?? { playedMs: 0, effectivePlays: 0 }
        day.playedMs += ev.playedMs
        if (ev.isEffectivePlay) day.effectivePlays += 1
        dayMap.set(ev.localDate, day)

        if (ev.localHour >= 0 && ev.localHour < 24) {
            hourDist[ev.localHour] += ev.playedMs
        }
    }

    let peakHour: number | null = null
    let peakHourMs = 0
    for (let h = 0; h < 24; h += 1) {
        if (hourDist[h] > peakHourMs) {
            peakHourMs = hourDist[h]
            peakHour = h
        }
    }

    let peakDay: PeriodReportSummary['peakDay'] = null
    for (const [localDate, stat] of dayMap.entries()) {
        if (!peakDay || stat.playedMs > peakDay.playedMs) {
            peakDay = {
                localDate,
                playedMs: stat.playedMs,
                effectivePlays: stat.effectivePlays,
            }
        }
    }

    const activeDates = Array.from(dayMap.keys()).sort()
    const { longestStreakDays } = computeStreaks(
        activeDates,
        activeDates[activeDates.length - 1] || ''
    )

    const topSongs = computeTopStats(events, musicMap, 'songs', 10) as TopStatsSongItem[]
    const topArtists = computeTopStats(events, musicMap, 'artists', 5) as TopStatsArtistItem[]
    const topAlbums = computeTopStats(events, musicMap, 'albums', 5) as TopStatsAlbumItem[]

    const personaTags: string[] = []
    if (events.length > 0) {
        const lateNightMs = hourDist[22] + hourDist[23] + hourDist[0] + hourDist[1] + hourDist[2] + hourDist[3]
        const morningMs = hourDist[6] + hourDist[7] + hourDist[8] + hourDist[9]
        if (totalPlayedMs > 0 && lateNightMs / totalPlayedMs >= 0.35) {
            personaTags.push('深夜静听党')
        } else if (totalPlayedMs > 0 && morningMs / totalPlayedMs >= 0.3) {
            personaTags.push('清晨唤醒派')
        }

        const avgCompletion = completionCount > 0 ? completionSum / completionCount : 0
        if (avgCompletion >= 0.85) {
            personaTags.push('全曲听完派')
        }

        if (topSongs.length > 0 && effectivePlays >= 5 && topSongs[0].playCount / effectivePlays >= 0.25) {
            personaTags.push('单曲循环达人')
        }

        if (songSet.size >= 25 && effectivePlays > 0 && songSet.size / effectivePlays >= 0.65) {
            personaTags.push('曲库探索家')
        }

        if (topAlbums.length > 0 && totalPlayedMs > 0 && topAlbums[0].playedMs / totalPlayedMs >= 0.35) {
            personaTags.push('整张专辑控')
        }

        if (personaTags.length === 0) {
            personaTags.push('日常随心听')
        }
    }

    let trendSeries: StatsTrendPoint[] = []
    if (periodType === 'month') {
        const [yStr, mStr] = periodKey.split('-')
        const y = Number(yStr)
        const m = Number(mStr)
        if (Number.isFinite(y) && Number.isFinite(m) && m >= 1 && m <= 12) {
            const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate()
            const startDate = `${yStr}-${mStr}-01`
            const endDate = `${yStr}-${mStr}-${String(lastDay).padStart(2, '0')}`
            trendSeries = buildDailyTrendSeries(events, startDate, endDate)
        }
    } else {
        trendSeries = buildMonthlyTrendSeries(events, periodKey.slice(0, 4))
    }

    return {
        periodType,
        periodKey,
        totalPlayedMs,
        effectivePlays,
        uniqueSongs: songSet.size,
        uniqueArtists: artistSet.size,
        activeDays: activeDates.length,
        longestStreakDays,
        peakHour,
        peakDay,
        topSongs,
        topArtists,
        topAlbums,
        personaTags,
        trendSeries,
    }
}

export function listAvailablePeriods(
    events: PlayEvent[],
    todayLocalDate: string
): { months: string[]; years: string[] } {
    const months = new Set<string>([todayLocalDate.slice(0, 7)])
    const years = new Set<string>([todayLocalDate.slice(0, 4)])
    for (const ev of events) {
        if (ev.localDate.length >= 7) months.add(ev.localDate.slice(0, 7))
        if (ev.localDate.length >= 4) years.add(ev.localDate.slice(0, 4))
    }
    return {
        months: Array.from(months).sort().reverse(),
        years: Array.from(years).sort().reverse(),
    }
}
