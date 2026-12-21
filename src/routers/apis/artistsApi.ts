import Router from '@koa/router'
import { artistUtil } from '../../utils/artists'

const artistsApiRoute = new Router()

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
  const result = await artistUtil.scan()
  ctx.body = { status: true, ...result }
})
.post('/artist/:name', async ctx => {
  const { name } = ctx.params
  const { covername } = (ctx.request.body || {}) as { covername?: string }
  let decodedName = name
  try {
    decodedName = decodeURIComponent(name)
  } catch {
    ctx.throw(400, 'invalid artist name encoding')
    return
  }
  const result = await artistUtil.updateArtist({ name: decodedName, covername })
  ctx.body = { status: result }
})
.delete('/artist/:name', async ctx => {
  const { name } = ctx.params
  let decodedName = name
  try {
    decodedName = decodeURIComponent(name)
  } catch {
    ctx.throw(400, 'invalid artist name encoding')
    return
  }
  const status = await artistUtil.deleteArtist({ name: decodedName })
  ctx.body = { status }
})

export { artistsApiRoute }
