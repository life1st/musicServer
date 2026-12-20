import type { PlayEndReason, PlayEventInput, PlaySourceType } from '../../types/analytics'

const MIN_PLAY_MS = 3_000

interface ActiveWebSession {
    clientEventId: string
    musicId: string
    albumId?: string
    startedAt: number
    accumulatedMs: number
    playingSince: number | null
    trackDurationMs: number
    sourceType: PlaySourceType
    sourceId?: string
}

function generateId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID()
    }
    return `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

class WebPlayTracker {
    private session: ActiveWebSession | null = null
    private nextSource: { sourceType: PlaySourceType; sourceId?: string } = {
        sourceType: 'unknown',
    }

    setSource(sourceType: PlaySourceType, sourceId?: string) {
        this.nextSource = { sourceType, sourceId }
    }

    startTrack(music: { id: string; albumId?: string }, durationMs = 0) {
        if (this.session && this.session.musicId !== music.id) {
            this.finish('skipped')
        }
        this.session = {
            clientEventId: generateId(),
            musicId: music.id,
            albumId: music.albumId,
            startedAt: Date.now(),
            accumulatedMs: 0,
            playingSince: null,
            trackDurationMs: Math.max(0, Math.round(durationMs)),
            sourceType: this.nextSource.sourceType,
            sourceId: this.nextSource.sourceId,
        }
    }

    updateDuration(durationMs: number) {
        if (!this.session || !Number.isFinite(durationMs) || durationMs <= 0) return
        this.session.trackDurationMs = Math.round(durationMs)
    }

    onPlaying() {
        if (!this.session || this.session.playingSince !== null) return
        this.session.playingSince = Date.now()
    }

    onPaused() {
        if (!this.session || this.session.playingSince === null) return
        const now = Date.now()
        this.session.accumulatedMs += Math.max(0, now - this.session.playingSince)
        this.session.playingSince = null
    }

    finish(endReason: PlayEndReason, options: { keepalive?: boolean } = {}) {
        const current = this.session
        if (!current) return
        this.session = null

        const now = Date.now()
        const extra = current.playingSince !== null ? Math.max(0, now - current.playingSince) : 0
        const playedMs = Math.round(current.accumulatedMs + extra)
        if (playedMs < MIN_PLAY_MS && endReason !== 'completed') {
            return
        }

        const payload: PlayEventInput = {
            clientEventId: current.clientEventId,
            musicId: current.musicId,
            albumId: current.albumId,
            startedAt: current.startedAt,
            endedAt: now,
            timezoneOffsetMin: -new Date().getTimezoneOffset(),
            playedMs,
            trackDurationMs: current.trackDurationMs,
            endReason,
            sourceType: current.sourceType,
            sourceId: current.sourceId,
            clientType: 'web',
            isOfflinePlay: false,
        }

        this.dispatch([payload], Boolean(options.keepalive))
    }

    private dispatch(events: PlayEventInput[], keepalive: boolean) {
        if (typeof window === 'undefined' || events.length === 0) return
        const body = JSON.stringify({ events })
        const token = window.localStorage?.getItem('music_server_auth_token') || ''
        const userHeader = window.localStorage?.getItem('music_server_user_id') || ''

        if (keepalive && !token && !userHeader && typeof navigator !== 'undefined' && navigator.sendBeacon) {
            const blob = new Blob([body], { type: 'application/json' })
            navigator.sendBeacon('/api/play-events/batch', blob)
            return
        }

        const headers: Record<string, string> = { 'Content-Type': 'application/json' }
        if (token) headers.Authorization = `Bearer ${token}`
        if (userHeader) headers['X-Music-User'] = userHeader

        void fetch('/api/play-events/batch', {
            method: 'POST',
            headers,
            body,
            keepalive,
        }).catch(() => {
            // Silently ignore network errors on telemetry flush
        })
    }
}

export const webPlayTracker = new WebPlayTracker()
