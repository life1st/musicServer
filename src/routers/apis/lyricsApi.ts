import Router from '@koa/router'
import lyrics from '../../controller/lyrics'

const lyricsApiRoute = new Router()

lyricsApiRoute
.get('/lyrics', async ctx => {
    ctx.body = { status: 'ok' }
})
.get('/lyrics/search', async ctx => {
    const { name, artist, album, withMeta } = ctx.request.query as {
        name?: string;
        artist?: string;
        album?: string;
        withMeta?: string;
    }
    if (!name || !name.trim()) {
        ctx.status = 400
        ctx.body = { error: 'query parameter "name" is required' }
        return
    }
    const query = {
        name: name.trim(),
        artist: artist?.trim(),
        album: album?.trim(),
    }
    if (withMeta === '1' || withMeta === 'true') {
        ctx.body = await lyrics.searchLyricsWithMeta(query)
        return
    }
    ctx.body = await lyrics.searchLyrics(query)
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
    const { text, provider, providerId } = (ctx.request.body || {}) as {
        text?: string;
        provider?: string;
        providerId?: string | number;
    }

    if (typeof text === 'string' && text.trim()) {
        const result = await lyrics.saveLyric(id, text)
        if (!result) {
            ctx.status = 404
            ctx.body = { error: 'music not found' }
            return
        }
        ctx.body = result
        return
    }

    if (provider === 'netease' && (typeof providerId === 'string' || typeof providerId === 'number')) {
        const outcome = await lyrics.saveLyricFromProvider(id, 'netease', providerId)
        if (outcome.status === 'music_not_found') {
            ctx.status = 404
            ctx.body = { error: 'music not found' }
            return
        }
        if (outcome.status === 'lyric_not_found') {
            ctx.status = 404
            ctx.body = {
                error: 'lyric not found for provider item',
                ...(outcome.detail ? { detail: outcome.detail } : {}),
                ...(outcome.providerCode !== undefined ? { providerCode: outcome.providerCode } : {}),
                ...(outcome.httpStatus !== undefined ? { upstreamStatus: outcome.httpStatus } : {}),
            }
            return
        }
        ctx.body = outcome.lyric
        return
    }

    ctx.status = 400
    ctx.body = { error: 'body field "text" or ("provider" + "providerId") is required' }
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
