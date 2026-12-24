import Router from '@koa/router'
import { library, ScanSseEvent } from '../../controller/library'
import { libraryTasks } from '../../controller/libraryTasks'
import type { TaskKind } from '../../types/libraryTask'
import { musicFileHandler } from '../file'
import { parsePagination, sanitizeSearchQuery } from '../../utils/security'

const libraryApiRoute = new Router()

const formatSseFrame = (ev: ScanSseEvent): string => {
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

libraryApiRoute
.get('/scan/status', async ctx => {
  ctx.body = library.getScanStatus()
})
.get('/scan/events', async ctx => {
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
  const rawScanId = ctx.query.scanId
  const clientScanId = typeof rawScanId === 'string' && rawScanId.trim() ? rawScanId.trim() : undefined

  const snapshot = library.getScanSnapshot(afterId, clientScanId)
  writeSafe(formatSseFrame({
    event: 'snapshot',
    id: snapshot.latestLogId > 0 ? snapshot.latestLogId : undefined,
    data: snapshot,
  }))

  unsubscribe = library.subscribeScanEvents({
    onEvent: (ev) => writeSafe(formatSseFrame(ev)),
    onClose: () => cleanup(true),
  })

  heartbeat = setInterval(() => {
    writeSafe(': ping\n\n')
  }, 20_000)
  heartbeat.unref?.()
})
.post('/scan', async ctx => {
  try {
    const body = (ctx.request.body || {}) as {
      skipExist?: boolean;
      skipDeleted?: boolean;
      checkModified?: boolean;
      pruneMissing?: boolean;
      pruneOnly?: boolean;
      dirConcurrency?: number;
      statConcurrency?: number;
    }
    const kind: TaskKind = body.pruneOnly
      ? 'prune'
      : body.pruneMissing
        ? 'sync'
        : 'scan'
    const result = libraryTasks.start(kind, {
      trigger: 'user',
      scanConfig: {
        skipExist: body.skipExist,
        skipDeleted: body.skipDeleted,
        checkModified: body.checkModified,
        pruneMissing: body.pruneMissing,
        pruneOnly: body.pruneOnly,
        dirConcurrency: body.dirConcurrency,
        statConcurrency: body.statConcurrency,
      },
    })
    void result
    const status = library.getScanStatus()
    ctx.body = {
      isScan: true,
      waiting: status.waiting,
      finishCount: library.finishCount,
      status,
    }
  } catch (e) {
    console.error('[api/scan] failed:', e)
    ctx.throw(500, 'scan failed')
  }
})
.get('/music_meta/:id', async ctx => {
  const { id } = ctx.params
  ctx.body = await library.getMusic(id, { needStream: false })
})
.post('/music_meta/:id', async ctx => {
  const { id } = ctx.params
  const { body } = ctx.request
  const isSuccess = await library.updateMeta(id, body as Record<string, any>)
  ctx.body = { isSuccess }
})
.get('/music_list/:pageNum', async ctx => {
  const { page, limit } = parsePagination(ctx.params.pageNum, ctx.query.limit)
  ctx.body = await library.getMusicList(page, limit)
})
.get('/search_music', async ctx => {
  const { q, pageNum, limit: rawLimit } = ctx.request.query
  const keyword = sanitizeSearchQuery(q)
  const { page, limit } = parsePagination(pageNum, rawLimit)
  ctx.body = await library.searchMusic(keyword, { pageNum: page, limit })
})
.delete('/music/:id', async ctx => {
  const { id } = ctx.params
  const status = await library.deleteMusic(id)
  ctx.body = { status }
})
.get('/music/:id', musicFileHandler)
.head('/music/:id', musicFileHandler)

export { libraryApiRoute }
