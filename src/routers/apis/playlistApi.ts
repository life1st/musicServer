import Router from '@koa/router'
import { playlist } from '../../controller/playlist'
import { excludeProps } from '../../utils/obj'
import { parsePagination } from '../../utils/security'

const playlistRoute = new Router()

playlistRoute
.get('/playlists', async ctx => {
    const { page, limit } = parsePagination(ctx.query.page ?? ctx.query.pageNum, ctx.query.limit)
    ctx.body = await playlist.getPlaylists({ page, limit })
})
.get('/playlist/:id', async ctx => {
    const { id } = ctx.params
    const needSongs = ctx.query.needSongs === 'true' || ctx.query.needSongs === '1'
    const data = await playlist.getPlaylist(id, { needSongs })
    ctx.body = data ? excludeProps(data, ['musicIds', '_id']) : {}
})
.post('/playlist', async ctx => {
    const { body } = ctx.request
    const list = await playlist.createPlaylist(body)
    ctx.body = list
})
.post('/playlist/:id', async ctx => {
    const { id } = ctx.params
    const { body } = ctx.request
    const isUpdate = await playlist.updatePlaylist(id, body)
    ctx.body = { isUpdate }
})
.delete('/playlist/:id', async ctx => {
    const { id } = ctx.params
    const isDelete = await playlist.deletePlaylist(id)
    ctx.body = { isDelete }
})

const playlistApiRoute = playlistRoute
export { playlistApiRoute }
