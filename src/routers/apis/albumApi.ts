import Router from '@koa/router'
import { album } from '../../controller/album'
import { libraryTasks } from '../../controller/libraryTasks'
import { excludeProps } from '../../utils/obj'
import { albumCoverFileHandler } from '../file'
import { parsePagination, sanitizeSearchQuery } from '../../utils/security'
import { parseAlbumSort } from '../../utils/pinyin'
import {
  albumCoverFetcher,
  searchAlbumCoverCandidates,
} from '../../utils/albumCoverProvider'
import { downloadValidatedImage, isAllowedCoverImageUrl } from '../../utils/coverProviderShared'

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
.post('/albums/fetch-covers', async ctx => {
  const albums = await album.getAllAlbums()
  const queued = albumCoverFetcher.enqueueMissing(albums)
  ctx.body = { status: true, queued, queue: albumCoverFetcher.getStatus() }
})
.get('/albums/fetch-covers/status', async ctx => {
  ctx.body = albumCoverFetcher.getStatus()
})
.get('/album_cover/:albumId', albumCoverFileHandler)
.get('/album/:id/cover-candidates', async ctx => {
  const { id } = ctx.params
  const found = await album.getAlbum(id)
  if (!found) {
    ctx.status = 404
    ctx.body = { error: 'album not found' }
    return
  }
  const customQuery = typeof ctx.query.q === 'string' ? ctx.query.q.trim() : ''
  const customArtist = typeof ctx.query.artist === 'string' ? ctx.query.artist.trim() : ''
  const albumName = customQuery || found.name
  const artistName = customQuery ? (customArtist || undefined) : (customArtist || found.albumArtist || found.artist)
  const candidates = await searchAlbumCoverCandidates({ albumName, artistName })
  ctx.body = {
    query: albumName,
    artist: artistName || '',
    candidates,
  }
})
.post('/album/:id/cover', async ctx => {
  const { id } = ctx.params
  const { imageUrl, covername } = (ctx.request.body || {}) as {
    imageUrl?: string;
    covername?: string;
  }
  if (!imageUrl && !covername) {
    ctx.status = 400
    ctx.body = { status: false, error: 'imageUrl or covername is required' }
    return
  }

  let updated = null
  if (covername) {
    updated = await album.applyCoverFromUpload(id, covername)
  } else if (imageUrl) {
    if (!isAllowedCoverImageUrl(imageUrl)) {
      ctx.status = 400
      ctx.body = { status: false, error: 'unsupported cover image host' }
      return
    }
    const downloaded = await downloadValidatedImage(imageUrl, { enforceAllowlist: true })
    if (!downloaded) {
      ctx.status = 400
      ctx.body = { status: false, error: 'failed to download valid cover image' }
      return
    }
    updated = await album.applyCoverFromBuffer({
      albumId: id,
      buffer: downloaded.buffer,
      ext: downloaded.ext,
      source: 'manual',
      overwriteDir: true,
    })
  }

  if (!updated) {
    ctx.status = 404
    ctx.body = { status: false, error: 'failed to update album cover' }
    return
  }
  ctx.body = { status: true, album: excludeProps(updated, ['_id', 'musicIds']) }
})
.post('/album/:id/refresh-cover', async ctx => {
  const { id } = ctx.params
  const updated = await albumCoverFetcher.refreshOne(id, true)
  const found = await album.getAlbum(id)
  ctx.body = {
    status: updated,
    album: found ? excludeProps(found, ['_id', 'musicIds']) : null,
  }
})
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
