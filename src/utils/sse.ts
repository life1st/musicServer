import type { Context } from 'koa'

export interface SseFrame {
    event: string;
    id?: number;
    data: unknown;
}

export interface SseSubscriber<TEvent extends SseFrame = SseFrame> {
    onEvent: (ev: TEvent) => void;
    onClose: () => void;
}

export interface AttachKoaSseStreamOptions<TEvent extends SseFrame = SseFrame> {
    retryMs?: number;
    heartbeatMs?: number;
    initialFrame?: SseFrame;
    subscribe: (subscriber: SseSubscriber<TEvent>) => () => void;
}

export const formatSseFrame = (ev: SseFrame): string => {
    const lines: string[] = []
    if (typeof ev.id === 'number' && ev.id > 0) {
        lines.push(`id: ${ev.id}`)
    }
    lines.push(`event: ${ev.event}`)
    lines.push(`data: ${JSON.stringify(ev.data)}`)
    return `${lines.join('\n')}\n\n`
}

const pickNonEmptyString = (primary: unknown, fallback: unknown): string => {
    if (typeof primary === 'string' && primary.trim()) return primary.trim()
    if (typeof fallback === 'string') return fallback.trim()
    return ''
}

export const parseAfterId = (rawHeader: unknown, rawQuery: unknown): number => {
    const candidate = pickNonEmptyString(rawHeader, rawQuery)
    if (!candidate) return 0
    const parsed = Number.parseInt(candidate, 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

export const attachKoaSseStream = <TEvent extends SseFrame = SseFrame>(
    ctx: Context,
    options: AttachKoaSseStreamOptions<TEvent>,
): ((endResponse?: boolean) => void) => {
    const {
        retryMs = 3000,
        heartbeatMs = 20_000,
        initialFrame,
        subscribe,
    } = options

    ;(ctx as Context & { compress?: boolean }).compress = false
    ctx.respond = false

    const req = ctx.req
    const res = ctx.res
    req.socket?.setTimeout(0)
    req.socket?.setNoDelay(true)
    req.socket?.setKeepAlive(true)

    res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
    })
    res.flushHeaders?.()

    let closed = false
    let heartbeat: NodeJS.Timeout | null = null
    let unsubscribe: (() => void) | null = null

    const cleanup = (endResponse = false) => {
        if (closed) return
        closed = true
        if (heartbeat) {
            clearInterval(heartbeat)
            heartbeat = null
        }
        if (unsubscribe) {
            const unsub = unsubscribe
            unsubscribe = null
            unsub()
        }
        req.off('close', onDisconnect)
        req.off('error', onDisconnect)
        res.off('close', onDisconnect)
        res.off('error', onDisconnect)
        if (endResponse && !res.writableEnded && !res.destroyed) {
            res.end()
        }
    }

    const onDisconnect = () => cleanup(false)

    const writeSafe = (chunk: string) => {
        if (closed || res.writableEnded || res.destroyed) return
        try {
            res.write(chunk)
        } catch {
            cleanup(false)
        }
    }

    req.on('close', onDisconnect)
    req.on('error', onDisconnect)
    res.on('close', onDisconnect)
    res.on('error', onDisconnect)

    writeSafe(`retry: ${retryMs}\n\n`)

    if (initialFrame) {
        writeSafe(formatSseFrame(initialFrame))
    }

    const unsub = subscribe({
        onEvent: (ev) => writeSafe(formatSseFrame(ev)),
        onClose: () => cleanup(true),
    })
    if (closed) {
        unsub()
    } else {
        unsubscribe = unsub
        heartbeat = setInterval(() => {
            writeSafe(': ping\n\n')
        }, heartbeatMs)
        heartbeat.unref?.()
    }

    return cleanup
}
