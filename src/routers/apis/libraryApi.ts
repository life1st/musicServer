import Router from '@koa/router'
import { library, ScanSseEvent } from '../../controller/library'
import { libraryTasks } from '../../controller/libraryTasks'
import type { TaskKind } from '../../types/libraryTask'
import { musicFileHandler } from '../file'
import { parsePagination, sanitizeSearchQuery } from '../../utils/security'
import { attachKoaSseStream, parseAfterId } from '../../utils/sse'

const libraryApiRoute = new Router()

libraryApiRoute
.get('/scan/status', async ctx => {
  ctx.body = library.getScanStatus()
})
.get('/scan/events', async ctx => {
  const afterId = parseAfterId(ctx.headers['last-event-id'], ctx.query.afterId)
  const rawScanId = ctx.query.scanId
  const clientScanId = typeof rawScanId === 'string' && rawScanId.trim() ? rawScanId.trim() : undefined

  const snapshot = library.getScanSnapshot(afterId, clientScanId)
  attachKoaSseStream<ScanSseEvent>(ctx, {
    initialFrame: {
      event: 'snapshot',
      id: snapshot.latestLogId > 0 ? snapshot.latestLogId : undefined,
      data: snapshot,
    },
    subscribe: (subscriber) => library.subscribeScanEvents(subscriber),
  })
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
