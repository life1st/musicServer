import type { Music } from './Music'

export type PlayEndReason = 'completed' | 'skipped' | 'stopped' | 'error'

export type PlaySourceType =
    | 'home'
    | 'album'
    | 'artist'
    | 'playlist'
    | 'search'
    | 'recommendation'
    | 'queue'
    | 'unknown'

export type ClientType = 'android' | 'ios' | 'web'

export type AuthMode = 'open' | 'single_token' | 'multi_user'

export interface AuthUserInfo {
    userId: string
    displayName: string
    authMode: AuthMode
}

export interface PlayEventInput {
    clientEventId: string
    musicId: string
    albumId?: string
    startedAt: number
    endedAt: number
    timezoneOffsetMin: number
    playedMs: number
    trackDurationMs: number
    completionRate?: number
    endReason: PlayEndReason
    sourceType?: PlaySourceType
    sourceId?: string
    clientType: ClientType
    isOfflinePlay?: boolean
}

export interface PlayEvent {
    id: string
    userId: string
    clientEventId: string
    musicId: string
    albumId?: string
    startedAt: number
    endedAt: number
    timezoneOffsetMin: number
    localDate: string
    localHour: number
    localWeekday: number
    playedMs: number
    trackDurationMs: number
    completionRate: number | null
    isEffectivePlay: boolean
    isQuickSkip: boolean
    endReason: PlayEndReason
    sourceType: PlaySourceType
    sourceId?: string
    clientType: ClientType
    isOfflinePlay: boolean
    createdAt: number
}

export interface HydratedPlayEvent extends PlayEvent {
    music?: Music | null
}

export interface UserTrackStats {
    userId: string
    musicId: string
    totalPlayCount: number
    totalSessionCount: number
    totalPlayedMs: number
    completeCount: number
    quickSkipCount: number
    avgCompletionRate: number
    firstPlayedAt: number
    lastPlayedAt: number
    lastEffectivePlayedAt: number | null
    lastSkippedAt: number | null
    hourBuckets: number[]
    updatedAt: number
}

export type PlaylistKind = 'user' | 'recommended'

export type RecommendationScene =
    | 'daily'
    | 'top_played'
    | 'rediscover'
    | 'time_slot'
    | 'unheard_explore'

export interface UnifiedPlaylist {
    id: string
    kind: PlaylistKind
    name: string
    description?: string
    musicIds: string[]
    songs?: Music[]
    songReasons?: Record<string, string>
    scene?: RecommendationScene
    pinned?: boolean
    pinnedAt?: number
    refreshable?: boolean
    updatedAt: string
}
