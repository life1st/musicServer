import Router from '@koa/router'
import { album } from '../../controller/album'
import { libraryTasks } from '../../controller/libraryTasks'
import { excludeProps } from '../../utils/obj'
import { albumCoverFileHandler } from '../file'
import { parsePagination, sanitizeSearchQuery } from '../../utils/security'
import { parseAlbumSort } from '../../utils/pinyin'

const albumApiRoute = new Router()

albumApiRoute
.post('/album_scan', async ctx => {
  const result = libraryTasks.start('rebuild_albums', { trigger: 'user' })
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
  ctx.body = { status: 'ok' }
})
.get('/album_cover/:albumId', albumCoverFileHandler)
.get('/album/:id', async ctx => {
  const { id } = ctx.params
  const needSongs = ctx.request.query.needSongs === 'true' || ctx.request.query.needSongs === '1'
  ctx.body = await album.getAlbum(id, { needSongs })
})
.post('/album/:id', async ctx => {
  const { id } = ctx.params
  const body = (ctx.request.body || {}) as any
  if (id !== body.albumId) {
    ctx.throw(403, 'albumId not match')
  } else {
    ctx.body = await album.updateAlbumBy({ album: excludeProps(body, ['songs']) })
  }
})
.get('/album_list/:pageNum', async ctx => {
  const { page, limit } = parsePagination(ctx.params.pageNum, ctx.request.query.limit)
  const artist = sanitizeSearchQuery(ctx.request.query.artist) || undefined
  const sort = parseAlbumSort(ctx.request.query.sort)
  const albumlist = await album.getAlbumList({ pageNum: page, artist, limit, sort })
  ctx.body = albumlist.map(item => excludeProps(item, ['_id', 'musicIds']))
})
.get('/search_album', async ctx => {
  const { q, pageNum, limit: rawLimit } = ctx.request.query
  const keyword = sanitizeSearchQuery(q)
  const { page, limit } = parsePagination(pageNum, rawLimit)
  const sort = parseAlbumSort(ctx.request.query.sort)
  const albums = await album.searchAlbums(keyword, page, limit, sort)
  ctx.body = albums.map(item => excludeProps(item, ['_id', 'musicIds']))
})

export { albumApiRoute }
