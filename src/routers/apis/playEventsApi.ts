import Router from '@koa/router'
import { getRequestUserId } from '../../middleware/auth'
import { playEventsModel } from '../../model/playEventsModel'
import { MAX_BATCH_EVENTS } from '../../utils/analytics'

const playEventsApiRoute = new Router({ prefix: '/play-events' })

playEventsApiRoute.post('/batch', async (ctx) => {
    const userId = getRequestUserId(ctx)
    const body = ctx.request.body as { events?: unknown[] } | unknown[] | undefined
    const events = Array.isArray(body) ? body : body?.events

    if (!Array.isArray(events)) {
        ctx.status = 400
        ctx.body = { error: 'events array is required' }
        return
    }
    if (events.length > MAX_BATCH_EVENTS) {
        ctx.status = 400
        ctx.body = { error: `batch size exceeds maximum of ${MAX_BATCH_EVENTS}` }
        return
    }

    const result = await playEventsModel.ingestBatch(userId, events)
    ctx.body = result
})

playEventsApiRoute.get('/', async (ctx) => {
    const userId = getRequestUserId(ctx)
    const page = Number.parseInt(String(ctx.query.page ?? '0'), 10)
    const limit = Number.parseInt(String(ctx.query.limit ?? '30'), 10)
    const musicId = typeof ctx.query.musicId === 'string' ? ctx.query.musicId : undefined

    const data = await playEventsModel.listEvents(userId, {
        page: Number.isFinite(page) ? page : 0,
        limit: Number.isFinite(limit) ? limit : 30,
        musicId,
        hydrate: true,
    })
    ctx.body = data
})

playEventsApiRoute.delete('/:eventId', async (ctx) => {
    const userId = getRequestUserId(ctx)
    const { eventId } = ctx.params
    if (!eventId) {
        ctx.status = 400
        ctx.body = { error: 'eventId is required' }
        return
    }
    const deleted = await playEventsModel.deleteEvent(userId, eventId)
    if (!deleted) {
        ctx.status = 404
        ctx.body = { error: 'Play event not found' }
        return
    }
    ctx.body = { deleted: true, eventId }
})

playEventsApiRoute.delete('/', async (ctx) => {
    const userId = getRequestUserId(ctx)
    const all = ctx.query.all === 'true' || ctx.query.all === '1'
    const beforeRaw = ctx.query.before ? Number(ctx.query.before) : undefined

    if (!all && (beforeRaw === undefined || !Number.isFinite(beforeRaw))) {
        ctx.status = 400
        ctx.body = { error: 'Specify all=true or valid before timestamp' }
        return
    }

    const deletedCount = await playEventsModel.clearEvents(userId, {
        all,
        before: beforeRaw,
    })
    ctx.body = { deletedCount }
})

export { playEventsApiRoute }
