import Router from '@koa/router'
import { apiRoute } from './api'
import { fileRoute } from './file'
import { healthHandler } from './health'

const route = new Router()

route
.get('/health', healthHandler)
.use('/api', apiRoute.routes(), apiRoute.allowedMethods())
.use('/file', fileRoute.routes(), fileRoute.allowedMethods())

export { route }
