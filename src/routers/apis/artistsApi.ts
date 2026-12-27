import Router from '@koa/router'
import { artistUtil } from '../../utils/artists'
import {
  artistCoverFetcher,
  searchArtistCoverCandidates,
} from '../../utils/artistCoverProvider'
import { downloadValidatedImage, isAllowedCoverImageUrl } from '../../utils/coverProviderShared'
import { libraryTasks } from '../../controller/libraryTasks'

const artistsApiRoute = new Router()

const decodeParam = (raw: string): string | null => {
  try {
    return decodeURIComponent(raw)
  } catch {
    return null
  }
}

artistsApiRoute
.get('/artists', async ctx => {
  const includeCompilation = ctx.query.includeCompilation === '1' || ctx.query.includeCompilation === 'true'
  const albumArtistsOnly = ctx.query.albumArtistsOnly === '1' || ctx.query.albumArtistsOnly === 'true'
  const rawSortBy = String(ctx.query.sortBy || 'pinyin')
  const sortBy = (rawSortBy === 'songCount' || rawSortBy === 'albumCount') ? rawSortBy : 'pinyin'
  const q = typeof ctx.query.q === 'string' ? ctx.query.q : undefined

  ctx.body = await artistUtil.getArtists({
    includeCompilation,
    albumArtistsOnly,
    sortBy,
    q,
  })
})
.post('/artists/scan', async ctx => {
  const started = libraryTasks.start('rebuild_artists', { trigger: 'user' })
  if ('error' in started) {
    ctx.status = 409
    ctx.body = {
      error: 'busy',
      current: started.current,
      elapsedMs: started.elapsedMs,
      estimatedRemainingMs: started.estimatedRemainingMs,
      estimatedRemainingSeconds: started.estimatedRemainingSeconds,
    }
    return
  }
  const finished = await started.done
  if (finished.state === 'failed') {
    ctx.status = 500
    ctx.body = {
      status: false,
      error: finished.errors?.[0]?.error || 'artist rebuild failed',
    }
    return
  }
  ctx.body = {
    status: finished.state === 'done',
    total: Number(finished.summary?.total ?? 0),
    pruned: Number(finished.summary?.pruned ?? 0),
    queuedCovers: Number(finished.summary?.queuedCovers ?? 0),
  }
})
.post('/artists/fetch-covers', async ctx => {
  const artists = await artistUtil.getArtists()
  const queued = artistCoverFetcher.enqueueMissing(artists)
  ctx.body = { status: true, queued, queue: artistCoverFetcher.getStatus() }
})
.get('/artists/fetch-covers/status', async ctx => {
  ctx.body = artistCoverFetcher.getStatus()
})
.post('/artists/merge', async ctx => {
  const { source, target, writeFileMeta } = (ctx.request.body || {}) as {
    source?: string;
    target?: string;
    writeFileMeta?: boolean;
  }
  if (!source || !target) {
    ctx.status = 400
    ctx.body = { status: false, error: 'source and target are required' }
    return
  }

  const [sourceArtist, targetArtist] = await Promise.all([
    artistUtil.getArtistByIdOrName(source),
    artistUtil.getArtistByIdOrName(target),
  ])
  if (!sourceArtist) {
    ctx.status = 400
    ctx.body = { status: false, error: 'source artist not found' }
    return
  }
  if (!targetArtist) {
    ctx.status = 400
    ctx.body = { status: false, error: 'target artist not found' }
    return
  }
  if (sourceArtist.artistId === targetArtist.artistId) {
    ctx.status = 400
    ctx.body = { status: false, error: 'cannot merge an artist into itself' }
    return
  }

  const started = libraryTasks.start('merge_artists', {
    trigger: 'user',
    mergeConfig: {
      source: sourceArtist.artistId,
      target: targetArtist.artistId,
      sourceName: sourceArtist.name,
      targetName: targetArtist.name,
      writeFileMeta: writeFileMeta !== false,
    },
  })
  if ('error' in started) {
    ctx.status = 409
    ctx.body = {
      status: false,
      error: 'busy',
      current: started.current,
      elapsedMs: started.elapsedMs,
      estimatedRemainingMs: started.estimatedRemainingMs,
      estimatedRemainingSeconds: started.estimatedRemainingSeconds,
    }
    return
  }

  ctx.status = 202
  ctx.body = {
    status: true,
    accepted: true,
    task: started.task,
    source: sourceArtist,
    target: targetArtist,
  }
})
.get('/artists/issues', async ctx => {
  const rawLimit = Number(ctx.query.limit ?? 100)
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(500, Math.floor(rawLimit))) : 100
  ctx.body = await artistUtil.getAbnormalTracks(limit)
})
.get('/artist/:idOrName', async ctx => {
  const decoded = decodeParam(ctx.params.idOrName)
  if (!decoded) {
    ctx.throw(400, 'invalid artist identifier encoding')
    return
  }
  const detail = await artistUtil.getArtistDetail(decoded)
  if (!detail) {
    ctx.status = 404
    ctx.body = { error: 'artist not found' }
    return
  }
  ctx.body = detail
})
.get('/artist/:idOrName/cover-candidates', async ctx => {
  const decoded = decodeParam(ctx.params.idOrName)
  if (!decoded) {
    ctx.throw(400, 'invalid artist identifier encoding')
    return
  }
  const artist = await artistUtil.getArtistByIdOrName(decoded)
  if (!artist) {
    ctx.status = 404
    ctx.body = { error: 'artist not found' }
    return
  }
  const customQuery = typeof ctx.query.q === 'string' ? ctx.query.q.trim() : ''
  const query = customQuery || artist.name
  const candidates = await searchArtistCoverCandidates({ artistName: query })
  ctx.body = { query, candidates }
})
.post('/artist/:idOrName/cover', async ctx => {
  const decoded = decodeParam(ctx.params.idOrName)
  if (!decoded) {
    ctx.throw(400, 'invalid artist identifier encoding')
    return
  }
  const artist = await artistUtil.getArtistByIdOrName(decoded)
  if (!artist) {
    ctx.status = 404
    ctx.body = { status: false, error: 'artist not found' }
    return
  }
  const { imageUrl, covername } = (ctx.request.body || {}) as {
    imageUrl?: string;
    covername?: string;
  }
  if (!imageUrl && !covername) {
    ctx.status = 400
    ctx.body = { status: false, error: 'imageUrl or covername is required' }
    return
  }

  let ok = false
  if (covername) {
    ok = await artistUtil.updateArtist({ artistId: artist.artistId, covername })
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
    ok = await artistUtil.setArtistCoverFromBuffer({
      artistIdOrName: artist.artistId,
      buffer: downloaded.buffer,
      ext: downloaded.ext,
      source: 'manual',
    })
  }

  const updated = await artistUtil.getArtistByIdOrName(artist.artistId)
  ctx.body = { status: ok, artist: updated }
})
.post('/artist/:idOrName/refresh-cover', async ctx => {
  const decoded = decodeParam(ctx.params.idOrName)
  if (!decoded) {
    ctx.throw(400, 'invalid artist identifier encoding')
    return
  }
  const updated = await artistCoverFetcher.refreshOne(decoded, true)
  const artist = await artistUtil.getArtistByIdOrName(decoded)
  ctx.body = { status: updated, artist }
})
.post('/artist/:name', async ctx => {
  const decodedName = decodeParam(ctx.params.name)
  if (!decodedName) {
    ctx.throw(400, 'invalid artist name encoding')
    return
  }
  const { covername } = (ctx.request.body || {}) as { covername?: string }
  const result = await artistUtil.updateArtist({ name: decodedName, covername })
  ctx.body = { status: result }
})
.delete('/artist/:name', async ctx => {
  const decodedName = decodeParam(ctx.params.name)
  if (!decodedName) {
    ctx.throw(400, 'invalid artist name encoding')
    return
  }
  const status = await artistUtil.deleteArtist({ name: decodedName })
  ctx.body = { status }
})

export { artistsApiRoute }
