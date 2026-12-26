import zlib from 'zlib'
import Koa from 'koa'
import staticHost from 'koa-static'
import bodyParser from 'koa-bodyparser'
import compress from 'koa-compress'
import { route } from './src/routers'
import { setServerShuttingDown } from './src/routers/health'
import { STATIC_DIR } from './src/utils/path'
import { staticHandler } from './src/routers/static'
import { errorHandler } from './src/middleware/errorHandler'
import { authMiddleware } from './src/middleware/auth'
import { library } from './src/controller/library'
import { libraryTasks } from './src/controller/libraryTasks'
import { runAlbumMetaBackfillOnce } from './src/utils/albumBackfill'

const app = new Koa()

app
.use(errorHandler)
.use(compress({
    filter: mime => /text|javascript|json|svg/i.test(mime) && !/event-stream/i.test(mime),
    threshold: 1024,
    gzip: {},
    deflate: {},
    br: {
        params: {
            [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
        },
    },
}))
.use(staticHandler)
.use(staticHost(STATIC_DIR, {
    maxAge: 365 * 24 * 60 * 60 * 1000,
    immutable: true,
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache')
        }
    },
}))
.use(bodyParser())
.use(authMiddleware)
.use(route.routes())

const PORT = Number(process.env.PORT) || 3000
const server = app.listen(PORT, () => {
    console.log(`app run@http://localhost:${PORT}`)
    if (process.env.NODE_ENV !== 'test') {
        void runAlbumMetaBackfillOnce().catch(() => {})
    }
})

const REVERSE_PROXY_KEEP_ALIVE_TIMEOUT_MS = 65_000
const REVERSE_PROXY_HEADERS_TIMEOUT_MS = 66_000
const DISABLE_LONG_STREAM_REQUEST_TIMEOUT_MS = 0

server.keepAliveTimeout = REVERSE_PROXY_KEEP_ALIVE_TIMEOUT_MS
server.headersTimeout = REVERSE_PROXY_HEADERS_TIMEOUT_MS
server.requestTimeout = DISABLE_LONG_STREAM_REQUEST_TIMEOUT_MS

const rawScanIntervalMin = process.env.MUSIC_SERVER_SCAN_INTERVAL_MIN
const scanIntervalMin = rawScanIntervalMin ? Number.parseInt(rawScanIntervalMin, 10) : 0
let scanTimer: NodeJS.Timeout | null = null
if (Number.isFinite(scanIntervalMin) && scanIntervalMin > 0) {
    scanTimer = setInterval(() => {
        void libraryTasks.start('scan', {
            trigger: 'schedule',
            scanConfig: { skipExist: true, skipDeleted: true, checkModified: true },
        })
    }, scanIntervalMin * 60_000)
    scanTimer.unref()
}

let shuttingDown = false
const shutdown = (signal: string) => {
    if (shuttingDown) {
        return
    }
    shuttingDown = true
    setServerShuttingDown(true)
    console.log(`[server] received ${signal}, closing gracefully...`)
    if (scanTimer) {
        clearInterval(scanTimer)
        scanTimer = null
    }
    libraryTasks.abort()
    libraryTasks.closeSseClients()
    library.stopScan()
    const forceTimer = setTimeout(() => {
        console.error('[server] forced shutdown after timeout')
        process.exit(1)
    }, 10_000)
    forceTimer.unref()
    server.close(() => {
        clearTimeout(forceTimer)
        process.exit(0)
    })
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
