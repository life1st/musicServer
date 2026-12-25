import Router from '@koa/router'
import { albumApiRoute } from './apis/albumApi'
import { libraryApiRoute } from './apis/libraryApi'
import { libraryTasksApiRoute } from './apis/libraryTasksApi'
import { playlistApiRoute } from './apis/playlistApi'
import { artistsApiRoute } from './apis/artistsApi'
import { lyricsApiRoute } from './apis/lyricsApi'
import { authApiRoute } from './apis/authApi'
import { playEventsApiRoute } from './apis/playEventsApi'
import { recommendationsApiRoute } from './apis/recommendationsApi'
import { statsApiRoute } from './apis/statsApi'
import { reportsApiRoute } from './apis/reportsApi'
import { semanticsApiRoute } from './apis/semanticsApi'
import { healthHandler } from './health'

const apiRoute = new Router()

apiRoute
.get('/health', healthHandler)
.use(albumApiRoute.routes(), albumApiRoute.allowedMethods())
.use(libraryApiRoute.routes(), libraryApiRoute.allowedMethods())
.use(libraryTasksApiRoute.routes(), libraryTasksApiRoute.allowedMethods())
.use(playlistApiRoute.routes(), playlistApiRoute.allowedMethods())
.use(artistsApiRoute.routes(), artistsApiRoute.allowedMethods())
.use(lyricsApiRoute.routes(), lyricsApiRoute.allowedMethods())
.use(authApiRoute.routes(), authApiRoute.allowedMethods())
.use(playEventsApiRoute.routes(), playEventsApiRoute.allowedMethods())
.use(recommendationsApiRoute.routes(), recommendationsApiRoute.allowedMethods())
.use(statsApiRoute.routes(), statsApiRoute.allowedMethods())
.use(reportsApiRoute.routes(), reportsApiRoute.allowedMethods())
.use(semanticsApiRoute.routes(), semanticsApiRoute.allowedMethods())
.get('/', async ctx => {
    ctx.body = 'hello from api handler.'
})

export { apiRoute }
