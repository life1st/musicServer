import type { PlayEvent, StatsTrendPoint } from '../../types/analytics'
import { DAY_MS, formatUtcDateString, parseDateKeyUtcMs } from './dateRange'

export function buildDailyTrendSeries(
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

export function buildMonthlyTrendSeries(events: PlayEvent[], year?: string): StatsTrendPoint[] {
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
