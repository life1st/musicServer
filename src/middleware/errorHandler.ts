import { Context, Next } from 'koa'
import { env } from '../utils/env'

const resolveErrorMessage = (err: any, status: number): string => {
    const expose = Boolean(err?.expose) || status < 500
    if ((expose || env.isDev) && err?.message) {
        return String(err.message)
    }
    return 'Internal Server Error'
}

export const errorHandler = async (ctx: Context, next: Next) => {
    try {
        await next()
    } catch (err: any) {
        const rawStatus = Number(err?.statusCode ?? err?.status)
        const status = Number.isInteger(rawStatus) && rawStatus >= 400 && rawStatus < 600
            ? rawStatus
            : 500

        if (status >= 500) {
            console.error('[server error]', ctx.method, ctx.path, err)
        }

        if (ctx.headerSent) {
            return
        }

        ctx.status = status
        ctx.body = { error: resolveErrorMessage(err, status) }
    }
}
