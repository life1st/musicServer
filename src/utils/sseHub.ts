import type { SseFrame, SseSubscriber } from './sse'

const DEFAULT_MAX_LOG_BUFFER = 500
const DEFAULT_STATUS_BROADCAST_INTERVAL_MS = 250

export interface SseHubEventNames {
    status: string;
    log: string;
    done: string;
}

export interface SseEventHubOptions<TStatus, TLog extends { id: number }> {
    maxLogBuffer?: number;
    statusBroadcastIntervalMs?: number;
    events: SseHubEventNames;
    wrapStatus?: (status: TStatus) => unknown;
    wrapLog?: (entry: TLog) => unknown;
    wrapDone?: (status: TStatus) => unknown;
}

export interface SseLogSnapshot<TLog extends { id: number }> {
    logs: TLog[];
    reset: boolean;
    truncated: boolean;
    latestLogId: number;
}

export class SseEventHub<
    TStatus,
    TLog extends { id: number },
    TEvent extends SseFrame = SseFrame,
> {
    private readonly maxLogBuffer: number
    private readonly statusBroadcastIntervalMs: number
    private readonly events: SseHubEventNames
    private readonly wrapStatus?: (status: TStatus) => unknown
    private readonly wrapLog?: (entry: TLog) => unknown
    private readonly wrapDone?: (status: TStatus) => unknown
    private logSeq = 0
    private logBuffer: TLog[] = []
    private lastStatusBroadcastAt = 0
    private subscribers = new Set<SseSubscriber<TEvent>>()

    constructor(options: SseEventHubOptions<TStatus, TLog>) {
        this.maxLogBuffer = options.maxLogBuffer ?? DEFAULT_MAX_LOG_BUFFER
        this.statusBroadcastIntervalMs = options.statusBroadcastIntervalMs ?? DEFAULT_STATUS_BROADCAST_INTERVAL_MS
        this.events = options.events
        this.wrapStatus = options.wrapStatus
        this.wrapLog = options.wrapLog
        this.wrapDone = options.wrapDone
    }

    get latestLogId(): number {
        return this.logSeq
    }

    clearLogs(): void {
        this.logBuffer = []
        this.lastStatusBroadcastAt = 0
    }

    emit(ev: TEvent): void {
        for (const sub of Array.from(this.subscribers)) {
            try {
                sub.onEvent(ev)
            } catch {
                // ignore broken client write
            }
        }
    }

    emitStatus(statusOrGetter: TStatus | (() => TStatus), force = false): void {
        const now = Date.now()
        if (!force && now - this.lastStatusBroadcastAt < this.statusBroadcastIntervalMs) {
            return
        }
        this.lastStatusBroadcastAt = now
        const status = typeof statusOrGetter === 'function'
            ? (statusOrGetter as () => TStatus)()
            : statusOrGetter
        const data = this.wrapStatus ? this.wrapStatus(status) : status
        this.emit({
            event: this.events.status,
            data,
        } as TEvent)
    }

    emitLog(entryInput: Omit<TLog, 'id'>): TLog {
        const entry = {
            ...entryInput,
            id: ++this.logSeq,
        } as TLog
        this.logBuffer.push(entry)
        if (this.logBuffer.length > this.maxLogBuffer) {
            this.logBuffer.splice(0, this.logBuffer.length - this.maxLogBuffer)
        }
        const data = this.wrapLog ? this.wrapLog(entry) : entry
        this.emit({
            event: this.events.log,
            id: entry.id,
            data,
        } as TEvent)
        return entry
    }

    emitDone(status: TStatus): void {
        const data = this.wrapDone ? this.wrapDone(status) : status
        this.emit({
            event: this.events.done,
            data,
        } as TEvent)
    }

    getSnapshot(
        afterId = 0,
        clientSessionId?: string,
        currentSessionId?: string | null,
    ): SseLogSnapshot<TLog> {
        const normalizedAfterId = Number.isFinite(afterId) && afterId > 0 ? Math.floor(afterId) : 0
        const sessionChanged = Boolean(
            clientSessionId && currentSessionId && clientSessionId !== currentSessionId,
        )
        const reset = normalizedAfterId <= 0 || normalizedAfterId > this.logSeq || sessionChanged

        if (reset) {
            return {
                logs: this.logBuffer.slice(),
                reset: true,
                truncated: false,
                latestLogId: this.logSeq,
            }
        }

        const logs = this.logBuffer.filter(item => item.id > normalizedAfterId)
        const truncated = this.logBuffer.length > 0 && this.logBuffer[0].id > normalizedAfterId + 1
        return {
            logs,
            reset: false,
            truncated,
            latestLogId: this.logSeq,
        }
    }

    subscribe(subscriber: SseSubscriber<TEvent>): () => void {
        this.subscribers.add(subscriber)
        return () => {
            this.subscribers.delete(subscriber)
        }
    }

    closeAll(): void {
        const clients = Array.from(this.subscribers)
        this.subscribers.clear()
        for (const client of clients) {
            try {
                client.onClose()
            } catch {
                // ignore close errors
            }
        }
    }
}
