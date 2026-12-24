import crypto from 'crypto'
import type {
    ClientType,
    PlayContextType,
    PlayEndReason,
    PlayEvent,
    PlayEventInput,
    PlaySourceType,
    UserTrackStats,
} from '../types/analytics'

export const MIN_RECORDABLE_PLAY_MS = 3_000
export const EFFECTIVE_PLAY_MIN_MS = 30_000
export const EFFECTIVE_PLAY_MIN_RATIO = 0.5
export const QUICK_SKIP_MAX_MS = 15_000
export const QUICK_SKIP_MAX_RATIO = 0.25
export const MAX_BATCH_EVENTS = 50

const VALID_END_REASONS = new Set<PlayEndReason>(['completed', 'skipped', 'stopped', 'error'])
const VALID_SOURCE_TYPES = new Set<PlaySourceType>([
    'home',
    'album',
    'artist',
    'playlist',
    'search',
    'recommendation',
    'queue',
    'unknown',
])
const VALID_CLIENT_TYPES = new Set<ClientType>(['android', 'ios', 'web'])
const VALID_CONTEXT_TYPES = new Set<PlayContextType>([
    'normal',
    'energy_boost',
    'driving',
    'workout',
    'focus',
])

const NON_NORMAL_RECOMMENDATION_SOURCE_CONTEXT: Record<string, PlayContextType> = {
    'rec:energy_boost': 'energy_boost',
    'rec-energy_boost': 'energy_boost',
    energy_boost: 'energy_boost',
    'rec:driving': 'driving',
    'rec-driving': 'driving',
    driving: 'driving',
    'rec:workout': 'workout',
    'rec-workout': 'workout',
    workout: 'workout',
    'rec:focus': 'focus',
    'rec-focus': 'focus',
    focus: 'focus',
}

export function resolvePlayContextType(
    rawContextType: unknown,
    sourceType: PlaySourceType,
    sourceId?: string
): PlayContextType {
    if (typeof rawContextType === 'string' && VALID_CONTEXT_TYPES.has(rawContextType as PlayContextType)) {
        return rawContextType as PlayContextType
    }
    if (sourceType === 'recommendation' && sourceId) {
        const key = sourceId.trim().toLowerCase()
        if (NON_NORMAL_RECOMMENDATION_SOURCE_CONTEXT[key]) {
            return NON_NORMAL_RECOMMENDATION_SOURCE_CONTEXT[key]
        }
    }
    return 'normal'
}

export function isNormalTimeSlotContext(contextType?: PlayContextType): boolean {
    return !contextType || contextType === 'normal'
}

export function sanitizeUserId(raw: unknown): string {
    if (typeof raw !== 'string') return 'default'
    const cleaned = raw.trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 64)
    return cleaned || 'default'
}

export interface ParsedUserTokenEntry {
    userId: string
    displayName: string
    token: string
}

/**
 * 解析 MUSIC_SERVER_USER_TOKENS 环境变量。
 * 支持两种格式：
 * 1) 逗号分隔: "alice:tok_a,bob:tok_b" 或 "alice|Alice:tok_a"
 * 2) JSON 对象: '{"alice":"tok_a","bob":"tok_b"}'
 */
export function parseUserTokensEnv(raw?: string): ParsedUserTokenEntry[] {
    if (!raw || !raw.trim()) return []
    const trimmed = raw.trim()

    if (trimmed.startsWith('{')) {
        try {
            const parsed = JSON.parse(trimmed) as Record<string, unknown>
            const entries: ParsedUserTokenEntry[] = []
            for (const [k, v] of Object.entries(parsed)) {
                if (typeof v !== 'string' || !v.trim()) continue
                const userId = sanitizeUserId(k)
                entries.push({ userId, displayName: k.trim() || userId, token: v.trim() })
            }
            return entries
        } catch {
            return []
        }
    }

    const entries: ParsedUserTokenEntry[] = []
    for (const segment of trimmed.split(',')) {
        const part = segment.trim()
        if (!part) continue
        const sepIdx = part.indexOf(':')
        if (sepIdx <= 0) continue
        const left = part.slice(0, sepIdx).trim()
        const token = part.slice(sepIdx + 1).trim()
        if (!token) continue
        const [rawId, rawDisplay] = left.split('|')
        const userId = sanitizeUserId(rawId)
        const displayName = (rawDisplay || rawId || userId).trim()
        entries.push({ userId, displayName, token })
    }
    return entries
}

export function computeLocalTimeParts(
    timestampMs: number,
    timezoneOffsetMin: number
): { localDate: string; localHour: number; localWeekday: number } {
    const safeOffset = Number.isFinite(timezoneOffsetMin)
        ? Math.max(-720, Math.min(840, Math.round(timezoneOffsetMin)))
        : 0
    const shifted = new Date(timestampMs + safeOffset * 60_000)
    const year = shifted.getUTCFullYear()
    const month = String(shifted.getUTCMonth() + 1).padStart(2, '0')
    const day = String(shifted.getUTCDate()).padStart(2, '0')
    return {
        localDate: `${year}-${month}-${day}`,
        localHour: shifted.getUTCHours(),
        localWeekday: shifted.getUTCDay(),
    }
}

export type NormalizePlayEventResult =
    | { status: 'ok'; event: PlayEvent }
    | { status: 'ignored'; clientEventId: string; reason: string }
    | { status: 'invalid'; reason: string }

export function normalizePlayEventInput(
    raw: Partial<PlayEventInput> | null | undefined,
    userId: string,
    now = Date.now()
): NormalizePlayEventResult {
    if (!raw || typeof raw !== 'object') {
        return { status: 'invalid', reason: 'Event payload must be an object' }
    }

    const clientEventId = typeof raw.clientEventId === 'string' ? raw.clientEventId.trim() : ''
    const musicId = typeof raw.musicId === 'string' ? raw.musicId.trim() : ''
    if (!clientEventId || clientEventId.length > 128) {
        return { status: 'invalid', reason: 'Missing or invalid clientEventId' }
    }
    if (!musicId || musicId.length > 128) {
        return { status: 'invalid', reason: 'Missing or invalid musicId' }
    }

    const endReason: PlayEndReason = VALID_END_REASONS.has(raw.endReason as PlayEndReason)
        ? (raw.endReason as PlayEndReason)
        : 'stopped'

    const playedMs = Number.isFinite(raw.playedMs)
        ? Math.max(0, Math.min(24 * 60 * 60 * 1000, Math.round(raw.playedMs as number)))
        : 0
    const trackDurationMs = Number.isFinite(raw.trackDurationMs)
        ? Math.max(0, Math.min(24 * 60 * 60 * 1000, Math.round(raw.trackDurationMs as number)))
        : 0

    // 丢弃 < 3s 且非自然播完的误触/快速切歌噪音
    if (playedMs < MIN_RECORDABLE_PLAY_MS && endReason !== 'completed') {
        return { status: 'ignored', clientEventId, reason: 'below_min_play_ms' }
    }

    const startedAt = Number.isFinite(raw.startedAt) && (raw.startedAt as number) > 0
        ? Math.round(raw.startedAt as number)
        : Math.max(0, now - playedMs)
    const endedAt = Number.isFinite(raw.endedAt) && (raw.endedAt as number) >= startedAt
        ? Math.round(raw.endedAt as number)
        : Math.max(startedAt, startedAt + playedMs)

    const timezoneOffsetMin = Number.isFinite(raw.timezoneOffsetMin)
        ? Math.max(-720, Math.min(840, Math.round(raw.timezoneOffsetMin as number)))
        : 0

    let completionRate: number | null = null
    if (trackDurationMs > 0) {
        completionRate = Math.max(0, Math.min(1, Number((playedMs / trackDurationMs).toFixed(4))))
    } else if (typeof raw.completionRate === 'number' && Number.isFinite(raw.completionRate)) {
        completionRate = Math.max(0, Math.min(1, Number(raw.completionRate.toFixed(4))))
    }

    const isEffectivePlay =
        endReason === 'completed' ||
        playedMs >= EFFECTIVE_PLAY_MIN_MS ||
        (completionRate !== null && completionRate >= EFFECTIVE_PLAY_MIN_RATIO)

    const isQuickSkip =
        endReason === 'skipped' &&
        playedMs < QUICK_SKIP_MAX_MS &&
        (completionRate === null || completionRate < QUICK_SKIP_MAX_RATIO)

    const sourceType: PlaySourceType = VALID_SOURCE_TYPES.has(raw.sourceType as PlaySourceType)
        ? (raw.sourceType as PlaySourceType)
        : 'unknown'
    const clientType: ClientType = VALID_CLIENT_TYPES.has(raw.clientType as ClientType)
        ? (raw.clientType as ClientType)
        : 'web'

    const normalizedSourceId =
        typeof raw.sourceId === 'string' && raw.sourceId.trim() ? raw.sourceId.trim() : undefined
    const contextType = resolvePlayContextType(raw.contextType, sourceType, normalizedSourceId)

    const { localDate, localHour, localWeekday } = computeLocalTimeParts(startedAt, timezoneOffsetMin)

    const event: PlayEvent = {
        id: crypto.randomUUID(),
        userId: sanitizeUserId(userId),
        clientEventId,
        musicId,
        ...(typeof raw.albumId === 'string' && raw.albumId.trim() ? { albumId: raw.albumId.trim() } : {}),
        startedAt,
        endedAt,
        timezoneOffsetMin,
        localDate,
        localHour,
        localWeekday,
        playedMs,
        trackDurationMs,
        completionRate,
        isEffectivePlay,
        isQuickSkip,
        endReason,
        sourceType,
        ...(normalizedSourceId ? { sourceId: normalizedSourceId } : {}),
        contextType,
        clientType,
        isOfflinePlay: Boolean(raw.isOfflinePlay),
        createdAt: now,
    }

    return { status: 'ok', event }
}

export function aggregateTrackStatsFromEvents(
    userId: string,
    musicId: string,
    events: PlayEvent[],
    now = Date.now()
): UserTrackStats | null {
    if (events.length === 0) return null

    let totalPlayCount = 0
    let totalSessionCount = 0
    let totalPlayedMs = 0
    let completeCount = 0
    let quickSkipCount = 0
    let completionSum = 0
    let completionSamples = 0
    let firstPlayedAt = Number.POSITIVE_INFINITY
    let lastPlayedAt = 0
    let lastEffectivePlayedAt: number | null = null
    let lastSkippedAt: number | null = null
    const hourBuckets = new Array<number>(24).fill(0)

    for (const evt of events) {
        totalSessionCount += 1
        totalPlayedMs += evt.playedMs
        if (evt.isEffectivePlay) {
            totalPlayCount += 1
            if (lastEffectivePlayedAt === null || evt.startedAt > lastEffectivePlayedAt) {
                lastEffectivePlayedAt = evt.startedAt
            }
            if (isNormalTimeSlotContext(evt.contextType) && evt.localHour >= 0 && evt.localHour < 24) {
                hourBuckets[evt.localHour] += 1
            }
        }
        if (evt.endReason === 'completed') {
            completeCount += 1
        }
        if (evt.isQuickSkip) {
            quickSkipCount += 1
            if (lastSkippedAt === null || evt.startedAt > lastSkippedAt) {
                lastSkippedAt = evt.startedAt
            }
        }
        if (evt.completionRate !== null && Number.isFinite(evt.completionRate)) {
            completionSum += evt.completionRate
            completionSamples += 1
        }
        if (evt.startedAt < firstPlayedAt) {
            firstPlayedAt = evt.startedAt
        }
        if (evt.startedAt > lastPlayedAt) {
            lastPlayedAt = evt.startedAt
        }
    }

    return {
        userId,
        musicId,
        totalPlayCount,
        totalSessionCount,
        totalPlayedMs,
        completeCount,
        quickSkipCount,
        avgCompletionRate:
            completionSamples > 0 ? Number((completionSum / completionSamples).toFixed(4)) : 0,
        firstPlayedAt: Number.isFinite(firstPlayedAt) ? firstPlayedAt : now,
        lastPlayedAt,
        lastEffectivePlayedAt,
        lastSkippedAt,
        hourBuckets,
        updatedAt: now,
    }
}
