import type { Music } from '../types/Music'
import type {
    PeriodReportSummary,
    PeriodReportType,
    PlayEvent,
    StatsDimension,
    StatsOverview,
    StatsRange,
    StatsTrendPoint,
    TopStatsAlbumItem,
    TopStatsArtistItem,
    TopStatsItem,
    TopStatsSongItem,
} from '../types/analytics'

const DAY_MS = 24 * 60 * 60 * 1000

export function formatUtcDateString(date: Date): string {
    const y = date.getUTCFullYear()
    const m = String(date.getUTCMonth() + 1).padStart(2, '0')
    const d = String(date.getUTCDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
}

export function getTodayLocalDate(fallbackNow = Date.now()): string {
    const d = new Date(fallbackNow)
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
}

function parseDateKeyUtcMs(dateStr: string): number {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
    if (!m) return NaN
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

function shiftDateKey(dateStr: string, deltaDays: number): string {
    const ms = parseDateKeyUtcMs(dateStr)
    if (!Number.isFinite(ms)) return dateStr
    return formatUtcDateString(new Date(ms + deltaDays * DAY_MS))
}

export function filterEventsByRange(
    events: PlayEvent[],
    range: StatsRange,
    todayLocalDate: string
): PlayEvent[] {
    if (range === 'all') return events
    if (range === '7d') {
        const startDate = shiftDateKey(todayLocalDate, -6)
        return events.filter((e) => e.localDate >= startDate && e.localDate <= todayLocalDate)
    }
    if (range === '30d') {
        const startDate = shiftDateKey(todayLocalDate, -29)
        return events.filter((e) => e.localDate >= startDate && e.localDate <= todayLocalDate)
    }
    if (range === 'month') {
        const monthPrefix = todayLocalDate.slice(0, 7)
        return events.filter((e) => e.localDate.startsWith(monthPrefix))
    }
    // year
    const yearPrefix = todayLocalDate.slice(0, 4)
    return events.filter((e) => e.localDate.startsWith(yearPrefix))
}

export function filterEventsByPeriod(
    events: PlayEvent[],
    periodType: PeriodReportType,
    periodKey: string
): PlayEvent[] {
    if (periodType === 'month') {
        const prefix = periodKey.slice(0, 7)
        return events.filter((e) => e.localDate.startsWith(prefix))
    }
    const prefix = periodKey.slice(0, 4)
    return events.filter((e) => e.localDate.startsWith(prefix))
}

export function computeStreaks(
    uniqueDates: string[],
    todayLocalDate: string
): { currentStreakDays: number; longestStreakDays: number } {
    if (uniqueDates.length === 0) {
        return { currentStreakDays: 0, longestStreakDays: 0 }
    }
    const sorted = Array.from(new Set(uniqueDates)).sort()
    let longest = 1
    let run = 1
    for (let i = 1; i < sorted.length; i += 1) {
        const prevMs = parseDateKeyUtcMs(sorted[i - 1])
        const currMs = parseDateKeyUtcMs(sorted[i])
        if (Number.isFinite(prevMs) && Number.isFinite(currMs) && currMs - prevMs === DAY_MS) {
            run += 1
            if (run > longest) longest = run
        } else {
            run = 1
        }
    }

    const dateSet = new Set(sorted)
    let current = 0
    let cursor = dateSet.has(todayLocalDate)
        ? todayLocalDate
        : dateSet.has(shiftDateKey(todayLocalDate, -1))
          ? shiftDateKey(todayLocalDate, -1)
          : ''

    while (cursor && dateSet.has(cursor)) {
        current += 1
        cursor = shiftDateKey(cursor, -1)
    }

    return { currentStreakDays: current, longestStreakDays: longest }
}

function buildDailyTrendSeries(
    events: PlayEvent[],
    startDate: string,
    endDate: string
): StatsTrendPoint[] {
    const bucket = new Map<string, { playedMs: number; effectivePlays: number }>()
    for (const ev of events) {
        const cur = bucket.get(ev.localDate) ?? { playedMs: 0, effectivePlays: 0 }
        cur.playedMs += ev.playedMs
        if (ev.isEffectivePlay) cur.effectivePlays += 1
        bucket.set(ev.localDate, cur)
    }

    const startMs = parseDateKeyUtcMs(startDate)
    const endMs = parseDateKeyUtcMs(endDate)
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
        return []
    }

    const result: StatsTrendPoint[] = []
    for (let ms = startMs; ms <= endMs; ms += DAY_MS) {
        const key = formatUtcDateString(new Date(ms))
        const stats = bucket.get(key) ?? { playedMs: 0, effectivePlays: 0 }
        result.push({
            key,
            label: `${Number(key.slice(5, 7))}/${Number(key.slice(8, 10))}`,
            playedMs: stats.playedMs,
            effectivePlays: stats.effectivePlays,
        })
    }
    return result
}

function buildMonthlyTrendSeries(events: PlayEvent[], year?: string): StatsTrendPoint[] {
    const bucket = new Map<string, { playedMs: number; effectivePlays: number }>()
    for (const ev of events) {
        const monthKey = ev.localDate.slice(0, 7)
        const cur = bucket.get(monthKey) ?? { playedMs: 0, effectivePlays: 0 }
        cur.playedMs += ev.playedMs
        if (ev.isEffectivePlay) cur.effectivePlays += 1
        bucket.set(monthKey, cur)
    }

    if (year) {
        const result: StatsTrendPoint[] = []
        for (let m = 1; m <= 12; m += 1) {
            const key = `${year}-${String(m).padStart(2, '0')}`
            const stats = bucket.get(key) ?? { playedMs: 0, effectivePlays: 0 }
            result.push({
                key,
                label: `${m}月`,
                playedMs: stats.playedMs,
                effectivePlays: stats.effectivePlays,
            })
        }
        return result
    }

    const keys = Array.from(bucket.keys()).sort()
    return keys.slice(-12).map((key) => {
        const stats = bucket.get(key) ?? { playedMs: 0, effectivePlays: 0 }
        return {
            key,
            label: key.slice(2),
            playedMs: stats.playedMs,
            effectivePlays: stats.effectivePlays,
        }
    })
}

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

export function computeTopStats(
    events: PlayEvent[],
    musicMap: Map<string, Music>,
    dimension: StatsDimension,
    limit = 20
): TopStatsItem[] {
    const safeLimit = Math.max(1, Math.min(100, limit))

    if (dimension === 'songs') {
        const map = new Map<
            string,
            { playCount: number; playedMs: number; completionSum: number; completionCount: number }
        >()
        for (const ev of events) {
            const cur = map.get(ev.musicId) ?? {
                playCount: 0,
                playedMs: 0,
                completionSum: 0,
                completionCount: 0,
            }
            if (ev.isEffectivePlay) cur.playCount += 1
            cur.playedMs += ev.playedMs
            if (typeof ev.completionRate === 'number' && Number.isFinite(ev.completionRate)) {
                cur.completionSum += ev.completionRate
                cur.completionCount += 1
            }
            map.set(ev.musicId, cur)
        }
        const items: TopStatsSongItem[] = Array.from(map.entries())
            .filter(([, v]) => v.playCount > 0 || v.playedMs > 0)
            .sort((a, b) => b[1].playCount - a[1].playCount || b[1].playedMs - a[1].playedMs)
            .slice(0, safeLimit)
            .map(([musicId, v]) => ({
                kind: 'songs',
                musicId,
                music: musicMap.get(musicId) ?? null,
                playCount: v.playCount,
                playedMs: v.playedMs,
                avgCompletionRate:
                    v.completionCount > 0 ? Number((v.completionSum / v.completionCount).toFixed(4)) : 0,
            }))
        return items
    }

    if (dimension === 'artists') {
        const map = new Map<
            string,
            { playCount: number; playedMs: number; songs: Set<string>; coverAlbumId?: string }
        >()
        for (const ev of events) {
            const music = musicMap.get(ev.musicId)
            const splitNames = Array.isArray(music?.artists) && music.artists.length > 0
                ? music.artists
                : [music?.artist?.trim() || '未知歌手']
            for (const artist of splitNames) {
                const cur = map.get(artist) ?? {
                    playCount: 0,
                    playedMs: 0,
                    songs: new Set<string>(),
                    coverAlbumId: music?.albumId || ev.albumId,
                }
                if (ev.isEffectivePlay) cur.playCount += 1
                cur.playedMs += ev.playedMs
                cur.songs.add(ev.musicId)
                if (!cur.coverAlbumId && (music?.albumId || ev.albumId)) {
                    cur.coverAlbumId = music?.albumId || ev.albumId
                }
                map.set(artist, cur)
            }
        }
        const items: TopStatsArtistItem[] = Array.from(map.entries())
            .sort((a, b) => b[1].playedMs - a[1].playedMs || b[1].playCount - a[1].playCount)
            .slice(0, safeLimit)
            .map(([artist, v]) => ({
                kind: 'artists',
                artist,
                playCount: v.playCount,
                playedMs: v.playedMs,
                uniqueSongs: v.songs.size,
                coverAlbumId: v.coverAlbumId,
            }))
        return items
    }

    // albums
    const map = new Map<
        string,
        { albumId: string; album: string; artist: string; playCount: number; playedMs: number; songs: Set<string> }
    >()
    for (const ev of events) {
        const music = musicMap.get(ev.musicId)
        const albumId = ev.albumId || music?.albumId || ''
        const album = music?.album?.trim() || '未知专辑'
        const key = albumId || album
        const cur = map.get(key) ?? {
            albumId,
            album,
            artist: music?.artist?.trim() || '未知歌手',
            playCount: 0,
            playedMs: 0,
            songs: new Set<string>(),
        }
        if (ev.isEffectivePlay) cur.playCount += 1
        cur.playedMs += ev.playedMs
        cur.songs.add(ev.musicId)
        map.set(key, cur)
    }
    const items: TopStatsAlbumItem[] = Array.from(map.values())
        .sort((a, b) => b.playedMs - a.playedMs || b.playCount - a.playCount)
        .slice(0, safeLimit)
        .map((v) => ({
            kind: 'albums',
            albumId: v.albumId,
            album: v.album,
            artist: v.artist,
            playCount: v.playCount,
            playedMs: v.playedMs,
            uniqueSongs: v.songs.size,
        }))
    return items
}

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
