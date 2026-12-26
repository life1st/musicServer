import Router from '@koa/router'
import { playEventsModel } from '../../model/playEventsModel'
import { libraryModel } from '../../model/libraryModel'
import { getRequestUserId } from '../../middleware/auth'
import {
    computePeriodReport,
    getTodayLocalDate,
    listAvailablePeriods,
} from '../../utils/stats'
import type { Music } from '../../types/Music'
import type { PeriodReportType } from '../../types/analytics'

const reportsApiRoute = new Router()

const resolvePeriodKey = (
    periodType: PeriodReportType,
    rawPeriod: string,
    today: string
): string => {
    if (periodType === 'month') {
        return /^\d{4}-\d{2}$/.test(rawPeriod) ? rawPeriod : today.slice(0, 7)
    }
    return /^\d{4}$/.test(rawPeriod) ? rawPeriod : today.slice(0, 4)
}

reportsApiRoute
    .get('/reports/periods', async (ctx) => {
        const userId = getRequestUserId(ctx)
        const rawLocalDate = String(ctx.query.localDate || '').trim()
        const todayLocalDate = /^\d{4}-\d{2}-\d{2}$/.test(rawLocalDate)
            ? rawLocalDate
            : getTodayLocalDate()
        const events = await playEventsModel.getUserEvents(userId)
        ctx.body = listAvailablePeriods(events, todayLocalDate)
    })
    .get('/reports/summary', async (ctx) => {
        const userId = getRequestUserId(ctx)
        const rawType = String(ctx.query.type || 'month')
        const periodType: PeriodReportType = rawType === 'year' ? 'year' : 'month'
        const today = getTodayLocalDate()
        const rawPeriod = String(ctx.query.period || '').trim()
        const periodKey = resolvePeriodKey(periodType, rawPeriod, today)

        const [events, allMusic] = await Promise.all([
            playEventsModel.getUserEvents(userId),
            libraryModel.getMusicList(0, 100_000),
        ])
        const musicMap = new Map<string, Music>(allMusic.map((m) => [m.id, m]))
        const report = computePeriodReport(events, musicMap, periodType, periodKey)

        ctx.body = { report }
    })

export { reportsApiRoute }
