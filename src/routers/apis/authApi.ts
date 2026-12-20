import Router from '@koa/router'
import { getRequestAuthUser } from '../../middleware/auth'

const authApiRoute = new Router({ prefix: '/auth' })

authApiRoute.get('/me', async (ctx) => {
    ctx.body = getRequestAuthUser(ctx)
})

export { authApiRoute }
