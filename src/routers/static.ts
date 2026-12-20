import fs from 'fs/promises'
import path from 'path'
import { Context, Next } from 'koa'
import { ROUTES } from '../static/consts'
import { STATIC_DIR } from '../utils/path'
import { env } from '../utils/env'

const STATIC_PREFIXES = Array.from(new Set(
    Object.values(ROUTES)
        .map(routePath => routePath.split('/')[1])
        .filter(Boolean)
))

let cachedIndexFile: string | null = null

const isFrontendRoute = (pathname: string): boolean => {
    if (pathname === '/') return true
    const firstSegment = pathname.split('/')[1] || ''
    return STATIC_PREFIXES.includes(firstSegment)
}

export const staticHandler = async (ctx: Context, next: Next) => {
    await next()
    const method = ctx.request.method.toUpperCase()
    if (method !== 'GET' || ctx.body || ctx.status !== 404) {
        return
    }

    const pathname = ctx.path || '/'
    if (pathname.startsWith('/api') || pathname.startsWith('/file')) {
        return
    }

    const accept = String(ctx.headers.accept || '')
    if (accept && !accept.includes('text/html') && !accept.includes('*/*')) {
        return
    }

    if (!isFrontendRoute(pathname)) {
        return
    }

    if (env.isDev || !cachedIndexFile) {
        cachedIndexFile = await fs.readFile(path.join(STATIC_DIR, 'index.html'), { encoding: 'utf-8' })
    }
    ctx.status = 200
    ctx.type = 'text/html; charset=utf-8'
    ctx.set('Cache-Control', 'no-cache')
    ctx.body = cachedIndexFile
}
