import Router from '@koa/router'
import { library } from '../../controller/library'
import { libraryTasks } from '../../controller/libraryTasks'
import { isTaskKind, type TaskSseEvent } from '../../types/libraryTask'
import { attachKoaSseStream, parseAfterId } from '../../utils/sse'

const libraryTasksApiRoute = new Router()

libraryTasksApiRoute
.get('/library/prune-preview', async ctx => {
    const current = libraryTasks.getCurrent()
    if (current) {
        ctx.status = 409
        ctx.body = { error: 'busy', current }
        return
    }
    ctx.body = await library.previewPrune()
})
.get('/library/tasks/current', async ctx => {
    ctx.body = libraryTasks.getState()
})
.get('/library/tasks/events', async ctx => {
    const afterId = parseAfterId(ctx.headers['last-event-id'], ctx.query.afterId)
    const rawTaskId = ctx.query.taskId
    const clientTaskId = typeof rawTaskId === 'string' && rawTaskId.trim() ? rawTaskId.trim() : undefined

    const snapshot = libraryTasks.getSnapshot(afterId, clientTaskId)
    attachKoaSseStream<TaskSseEvent>(ctx, {
        initialFrame: {
            event: 'snapshot',
            id: snapshot.latestLogId > 0 ? snapshot.latestLogId : undefined,
            data: snapshot,
        },
        subscribe: (subscriber) => libraryTasks.subscribe(subscriber),
    })
})
.post('/library/tasks', async ctx => {
    const body = (ctx.request.body || {}) as { kind?: unknown }
    if (!isTaskKind(body.kind)) {
        ctx.status = 400
        ctx.body = { error: 'invalid kind' }
        return
    }
    const result = libraryTasks.start(body.kind, { trigger: 'user' })
    if ('error' in result) {
        ctx.status = 409
        ctx.body = {
            error: 'busy',
            current: result.current,
            elapsedMs: result.elapsedMs,
            estimatedRemainingMs: result.estimatedRemainingMs,
            estimatedRemainingSeconds: result.estimatedRemainingSeconds,
        }
        return
    }
    ctx.status = 202
    ctx.body = { task: result.task }
})
.post('/library/tasks/:id/abort', async ctx => {
    const result = libraryTasks.abort(ctx.params.id)
    if ('error' in result) {
        ctx.status = result.status
        ctx.body = result.task
            ? { error: result.error, task: result.task }
            : { error: result.error }
        return
    }
    ctx.status = 200
    ctx.body = { task: result.task }
})

export { libraryTasksApiRoute }
