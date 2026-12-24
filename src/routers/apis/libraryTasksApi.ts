import Router from '@koa/router'
import { library } from '../../controller/library'
import { libraryTasks } from '../../controller/libraryTasks'
import { isTaskKind, type TaskSseEvent } from '../../types/libraryTask'

const libraryTasksApiRoute = new Router()

const formatSseFrame = (ev: TaskSseEvent): string => {
    const lines: string[] = []
    if (typeof ev.id === 'number' && ev.id > 0) {
        lines.push(`id: ${ev.id}`)
    }
    lines.push(`event: ${ev.event}`)
    lines.push(`data: ${JSON.stringify(ev.data)}`)
    return `${lines.join('\n')}\n\n`
}

const parseAfterId = (rawHeader: unknown, rawQuery: unknown): number => {
    const candidate = typeof rawHeader === 'string' && rawHeader.trim()
        ? rawHeader.trim()
        : (typeof rawQuery === 'string' ? rawQuery.trim() : '')
    if (!candidate) return 0
    const parsed = Number.parseInt(candidate, 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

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
    ;(ctx as any).compress = false
    ctx.respond = false

    const req = ctx.req
    const res = ctx.res
    req.socket?.setTimeout(0)
    req.socket?.setNoDelay(true)
    req.socket?.setKeepAlive(true)

    res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
    })
    res.flushHeaders?.()

    let closed = false
    let heartbeat: NodeJS.Timeout | null = null
    let unsubscribe: (() => void) | null = null

    const cleanup = (endResponse = false) => {
        if (closed) return
        closed = true
        if (heartbeat) {
            clearInterval(heartbeat)
            heartbeat = null
        }
        if (unsubscribe) {
            unsubscribe()
            unsubscribe = null
        }
        req.off('close', onDisconnect)
        req.off('error', onDisconnect)
        res.off('close', onDisconnect)
        res.off('error', onDisconnect)
        if (endResponse && !res.writableEnded && !res.destroyed) {
            res.end()
        }
    }

    const onDisconnect = () => cleanup(false)

    const writeSafe = (chunk: string) => {
        if (closed || res.writableEnded || res.destroyed) return
        try {
            res.write(chunk)
        } catch {
            cleanup(false)
        }
    }

    req.on('close', onDisconnect)
    req.on('error', onDisconnect)
    res.on('close', onDisconnect)
    res.on('error', onDisconnect)

    writeSafe('retry: 3000\n\n')

    const afterId = parseAfterId(ctx.headers['last-event-id'], ctx.query.afterId)
    const rawTaskId = ctx.query.taskId
    const clientTaskId = typeof rawTaskId === 'string' && rawTaskId.trim() ? rawTaskId.trim() : undefined

    const snapshot = libraryTasks.getSnapshot(afterId, clientTaskId)
    writeSafe(formatSseFrame({
        event: 'snapshot',
        id: snapshot.latestLogId > 0 ? snapshot.latestLogId : undefined,
        data: snapshot,
    }))

    unsubscribe = libraryTasks.subscribe({
        onEvent: (ev) => writeSafe(formatSseFrame(ev)),
        onClose: () => cleanup(true),
    })

    heartbeat = setInterval(() => {
        writeSafe(': ping\n\n')
    }, 20_000)
    heartbeat.unref?.()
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
        ctx.body = { error: 'busy', current: result.current }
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
