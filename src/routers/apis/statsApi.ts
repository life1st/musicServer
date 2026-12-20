import Router from '@koa/router'
import { playEventsModel } from '../../model/playEventsModel'
import { libraryModel } from '../../model/libraryModel'
import { getRequestUserId } from '../../middleware/auth'
import {
    computeStatsOverview,
    computeTopStats,
    filterEventsByRange,
    getTodayLocalDate,
} from '../../utils/stats'
import type { Music } from '../../types/Music'
import type { StatsDimension, StatsRange } from '../../types/analytics'

const VALID_RANGES = new Set<StatsRange>(['7d', '30d', 'month', 'year', 'all'])
const VALID_DIMENSIONS = new Set<StatsDimension>(['songs', 'artists', 'albums'])

const statsApiRoute = new Router()

function parseRange(raw: unknown): StatsRange {
    const val = String(raw || '30d') as StatsRange
    return VALID_RANGES.has(val) ? val : '30d'
}

function parseLocalDate(raw: unknown): string {
    const val = String(raw || '').trim()
    return /^\d{4}-\d{2}-\d{2}$/.test(val) ? val : getTodayLocalDate()
}

statsApiRoute
    .get('/stats/overview', async (ctx) => {
        const userId = getRequestUserId(ctx)
        const range = parseRange(ctx.query.range)
        const localDate = parseLocalDate(ctx.query.localDate)

        const [events, allMusic] = await Promise.all([
            playEventsModel.getUserEvents(userId),
            libraryModel.getMusicList(0, 100_000),
        ])
        const musicMap = new Map<string, Music>(allMusic.map((m) => [m.id, m]))
        const overview = computeStatsOverview(events, musicMap, range, localDate)

        ctx.body = { overview }
    })
    .get('/stats/top', async (ctx) => {
        const userId = getRequestUserId(ctx)
        const range = parseRange(ctx.query.range)
        const localDate = parseLocalDate(ctx.query.localDate)
        const rawDim = String(ctx.query.dimension || 'songs') as StatsDimension
        const dimension: StatsDimension = VALID_DIMENSIONS.has(rawDim) ? rawDim : 'songs'
        const rawLimit = Number(ctx.query.limit ?? 20)
        const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, Math.floor(rawLimit))) : 20

        const [allEvents, allMusic] = await Promise.all([
            playEventsModel.getUserEvents(userId),
            libraryModel.getMusicList(0, 100_000),
        ])
        const musicMap = new Map<string, Music>(allMusic.map((m) => [m.id, m]))
        const filtered = filterEventsByRange(allEvents, range, localDate)
        const list = computeTopStats(filtered, musicMap, dimension, limit)

        ctx.body = { dimension, range, list }
    })

export { statsApiRoute }
