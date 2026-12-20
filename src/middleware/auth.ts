import crypto from 'crypto'
import { Context, Next } from 'koa'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

const timingSafeMatch = (expected: string, actual: string): boolean => {
    const expectedBuf = Buffer.from(expected, 'utf-8')
    const actualBuf = Buffer.from(actual, 'utf-8')
    if (expectedBuf.length !== actualBuf.length) {
        return false
    }
    return crypto.timingSafeEqual(expectedBuf, actualBuf)
}

export const authMiddleware = async (ctx: Context, next: Next) => {
    const token = process.env.MUSIC_SERVER_AUTH_TOKEN
    if (!token) {
        await next()
        return
    }

    const reqPath = ctx.path || ''
    const isProtectedPrefix = reqPath.startsWith('/api') || reqPath.startsWith('/file')
    if (!isProtectedPrefix || SAFE_METHODS.has(ctx.method.toUpperCase())) {
        await next()
        return
    }

    const authHeader = typeof ctx.headers.authorization === 'string'
        ? ctx.headers.authorization
        : ''
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
    const headerToken = bearerMatch
        ? bearerMatch[1].trim()
        : (typeof ctx.headers['x-auth-token'] === 'string' ? ctx.headers['x-auth-token'].trim() : '')

    if (!headerToken || !timingSafeMatch(token, headerToken)) {
        ctx.status = 401
        ctx.body = { error: 'Unauthorized' }
        return
    }

    await next()
}
