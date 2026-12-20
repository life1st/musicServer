import Router from '@koa/router'
import lyrics from '../../controller/lyrics'

const lyricsApiRoute = new Router()

lyricsApiRoute
.get('/lyrics', async ctx => {
    ctx.body = { status: 'ok' }
})
.get('/lyrics/search', async ctx => {
    const { name, artist, album } = ctx.request.query as {
        name?: string;
        artist?: string;
        album?: string;
    }
    if (!name || !name.trim()) {
        ctx.status = 400
        ctx.body = { error: 'query parameter "name" is required' }
        return
    }
    ctx.body = await lyrics.searchLyrics({
        name: name.trim(),
        artist: artist?.trim(),
        album: album?.trim(),
    })
})
.get('/lyric/:id', async ctx => {
    const { id } = ctx.params
    const refresh = ctx.request.query.refresh === '1' || ctx.request.query.refresh === 'true'
    const result = await lyrics.getLyricByMusicId(id, { refresh })
    if (!result) {
        ctx.status = 404
        ctx.body = { error: 'music not found' }
        return
    }
    ctx.body = result
})
.post('/lyric/:id', async ctx => {
    const { id } = ctx.params
    const { text } = (ctx.request.body || {}) as { text?: string }
    if (typeof text !== 'string' || !text.trim()) {
        ctx.status = 400
        ctx.body = { error: 'body field "text" is required' }
        return
    }
    const result = await lyrics.saveLyric(id, text)
    if (!result) {
        ctx.status = 404
        ctx.body = { error: 'music not found' }
        return
    }
    ctx.body = result
})
.delete('/lyric/:id', async ctx => {
    const { id } = ctx.params
    const result = await lyrics.deleteLyric(id)
    if (!result) {
        ctx.status = 404
        ctx.body = { error: 'music not found' }
        return
    }
    ctx.body = result
})

export { lyricsApiRoute }
