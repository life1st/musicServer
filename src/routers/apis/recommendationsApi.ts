import Router from '@koa/router'
import { getRequestUserId } from '../../middleware/auth'
import { recommendationsService } from '../../controller/recommendations'
import { isRecommendationScene, type TopPlayedRange } from '../../utils/recommendations'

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
