import Koa from 'koa'
import staticHost from 'koa-static'
import bodyParser from 'koa-bodyparser'
import compress from 'koa-compress'
import { route } from './src/routers'
import { STATIC_DIR } from './src/utils/path'
import { staticHandler } from './src/routers/static'

const flush = require('zlib').constants.Z_SYNC_FLUSH
const app = new Koa()

app
.use(compress({
    filter: mime => /text|javascript|json/i.test(mime),
    threshold: 1000,
    gzip: { flush },
    deflate: { flush },
    br: false
}))
.use(staticHandler)
.use(staticHost(STATIC_DIR, {
    maxAge: 1000 * 60 * 60,
}))
.use(bodyParser())
.use(route.routes())

const PORT = Number(process.env.PORT) || 3000
const server = app.listen(PORT, () => {
    console.log(`app run@http://localhost:${PORT}`)
})

// Avoid premature 5s keep-alive resets behind reverse proxies (e.g. Nginx 60s)
// and prevent Node 18+/20 default requestTimeout from cutting off long audio streams.
server.keepAliveTimeout = 65_000
server.headersTimeout = 66_000
server.requestTimeout = 0
