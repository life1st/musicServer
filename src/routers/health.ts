import type { Context } from 'koa'

let serverShuttingDown = false

export const setServerShuttingDown = (value: boolean): void => {
    serverShuttingDown = value
}

export const isServerShuttingDown = (): boolean => serverShuttingDown

export const healthHandler = (ctx: Context): void => {
    ctx.set('Cache-Control', 'no-store')
    const payload = {
        status: serverShuttingDown ? 'shutting_down' : 'ok',
        uptime: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
    }
    ctx.status = serverShuttingDown ? 503 : 200
    ctx.body = payload
}
