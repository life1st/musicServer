import type { PeriodReportType, PlayEvent, StatsRange } from '../../types/analytics'

export const DAY_MS = 24 * 60 * 60 * 1000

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

export function parseDateKeyUtcMs(dateStr: string): number {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
    if (!m) return NaN
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
}

export function shiftDateKey(dateStr: string, deltaDays: number): string {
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

const resolveInitialStreakDate = (dateSet: Set<string>, todayLocalDate: string): string => {
    if (dateSet.has(todayLocalDate)) return todayLocalDate
    const yesterday = shiftDateKey(todayLocalDate, -1)
    if (dateSet.has(yesterday)) return yesterday
    return ''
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
    let cursor = resolveInitialStreakDate(dateSet, todayLocalDate)

    while (cursor && dateSet.has(cursor)) {
        current += 1
        cursor = shiftDateKey(cursor, -1)
    }

    return { currentStreakDays: current, longestStreakDays: longest }
}
