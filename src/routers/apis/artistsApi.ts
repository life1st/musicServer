import Router from '@koa/router'
import { artistUtil } from '../../utils/artists'

const artistsApiRoute = new Router()

artistsApiRoute
.get('/artists', async ctx => {
  ctx.body = await artistUtil.getArtists()
})
.post('/artists/scan', async ctx => {
  await artistUtil.scan()
  ctx.body = { status: true }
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