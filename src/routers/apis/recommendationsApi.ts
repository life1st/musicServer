import Router from '@koa/router'
import { getRequestUserId } from '../../middleware/auth'
import { recommendationsService } from '../../controller/recommendations'
import { isRecommendationScene, type TopPlayedRange } from '../../utils/recommendations'
import { isPrimaryGenre } from '../../utils/semantics'

const recommendationsApiRoute = new Router({ prefix: '/recommendations' })

recommendationsApiRoute.get('/overview', async (ctx) => {
    const userId = getRequestUserId(ctx)
    const localDate = typeof ctx.query.localDate === 'string' ? ctx.query.localDate : undefined
    const localHour = ctx.query.localHour !== undefined ? Number(ctx.query.localHour) : undefined

    const list = await recommendationsService.getOverview(userId, {
        localDate,
        localHour: Number.isFinite(localHour) ? localHour : undefined,
    })
    ctx.body = { list }
})

recommendationsApiRoute.get('/pinned', async (ctx) => {
    const userId = getRequestUserId(ctx)
    const localDate = typeof ctx.query.localDate === 'string' ? ctx.query.localDate : undefined
    const localHour = ctx.query.localHour !== undefined ? Number(ctx.query.localHour) : undefined

    const list = await recommendationsService.getPinnedPlaylists(userId, {
        localDate,
        localHour: Number.isFinite(localHour) ? localHour : undefined,
    })
    ctx.body = { list }
})

recommendationsApiRoute.get('/genres', async (ctx) => {
    const userId = getRequestUserId(ctx)
    const genres = await recommendationsService.getAvailableGenres(userId)
    ctx.body = { genres }
})

recommendationsApiRoute.get('/genre/:genre', async (ctx) => {
    const { genre } = ctx.params
    if (!isPrimaryGenre(genre)) {
        ctx.status = 400
        ctx.body = { error: `Unknown primary genre: ${genre}` }
        return
    }
    const userId = getRequestUserId(ctx)
    const localDate = typeof ctx.query.localDate === 'string' ? ctx.query.localDate : undefined
    const localHour = ctx.query.localHour !== undefined ? Number(ctx.query.localHour) : undefined
    const refresh = ctx.query.refresh === 'true' || ctx.query.refresh === '1'
    const limit = ctx.query.limit !== undefined ? Number(ctx.query.limit) : undefined

    const playlist = await recommendationsService.getGenreMixPlaylist(userId, genre, {
        localDate,
        localHour: Number.isFinite(localHour) ? localHour : undefined,
        refresh,
        limit: Number.isFinite(limit) ? limit : undefined,
        includeSongs: true,
    })
    ctx.body = { playlist }
})

recommendationsApiRoute.post('/radio-next', async (ctx) => {
    const userId = getRequestUserId(ctx)
    const body = (ctx.request.body || {}) as {
        seedMusicIds?: unknown
        recentPlayedIds?: unknown
        recentSkippedIds?: unknown
        excludeIds?: unknown
        limit?: unknown
        explorationRate?: unknown
        localHour?: unknown
    }

    const toStringList = (val: unknown, maxLen = 200): string[] =>
        Array.isArray(val)
            ? val
                  .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
                  .slice(0, maxLen)
            : []

    const seedMusicIds = toStringList(body.seedMusicIds, 10)
    const recentPlayedIds = toStringList(body.recentPlayedIds, 20)
    const recentSkippedIds = toStringList(body.recentSkippedIds, 20)
    const excludeIds = toStringList(body.excludeIds, 500)
    const limit = typeof body.limit === 'number' && Number.isFinite(body.limit) ? body.limit : 5
    const explorationRate =
        typeof body.explorationRate === 'number' && Number.isFinite(body.explorationRate)
            ? body.explorationRate
            : undefined
    const localHour =
        typeof body.localHour === 'number' && Number.isFinite(body.localHour)
            ? body.localHour
            : undefined

    const result = await recommendationsService.getRadioNext(userId, {
        seedMusicIds,
        recentPlayedIds,
        recentSkippedIds,
        excludeIds,
        limit,
        explorationRate,
        localHour,
    })
    ctx.body = result
})

recommendationsApiRoute.get('/:scene', async (ctx) => {
    const { scene } = ctx.params
    if (!isRecommendationScene(scene)) {
        ctx.status = 400
        ctx.body = { error: `Unknown recommendation scene: ${scene}` }
        return
    }
    const userId = getRequestUserId(ctx)
    const localDate = typeof ctx.query.localDate === 'string' ? ctx.query.localDate : undefined
    const localHour = ctx.query.localHour !== undefined ? Number(ctx.query.localHour) : undefined
    const rangeRaw = typeof ctx.query.range === 'string' ? ctx.query.range : '30d'
    const range: TopPlayedRange =
        rangeRaw === '7d' || rangeRaw === '30d' || rangeRaw === 'all' ? rangeRaw : '30d'
    const refresh = ctx.query.refresh === 'true' || ctx.query.refresh === '1'
    const limit = ctx.query.limit !== undefined ? Number(ctx.query.limit) : undefined

    const playlist = await recommendationsService.getRecommendationPlaylist(userId, scene, {
        localDate,
        localHour: Number.isFinite(localHour) ? localHour : undefined,
        range,
        refresh,
        limit: Number.isFinite(limit) ? limit : undefined,
        includeSongs: true,
    })
    ctx.body = { playlist }
})

recommendationsApiRoute.post('/:scene/pin', async (ctx) => {
    const { scene } = ctx.params
    if (!isRecommendationScene(scene)) {
        ctx.status = 400
        ctx.body = { error: `Unknown recommendation scene: ${scene}` }
        return
    }
    const userId = getRequestUserId(ctx)
    const doc = await recommendationsService.pinScene(userId, scene)
    ctx.body = {
        pinned: true,
        playlistId: doc.playlistId,
        scene: doc.scene,
        pinnedAt: doc.pinnedAt,
    }
})

recommendationsApiRoute.delete('/:scene/pin', async (ctx) => {
    const { scene } = ctx.params
    if (!isRecommendationScene(scene)) {
        ctx.status = 400
        ctx.body = { error: `Unknown recommendation scene: ${scene}` }
        return
    }
    const userId = getRequestUserId(ctx)
    const removed = await recommendationsService.unpinScene(userId, scene)
    ctx.body = {
        pinned: false,
        removed,
        playlistId: `rec:${scene}`,
        scene,
    }
})

export { recommendationsApiRoute }
