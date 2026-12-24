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

export type PlayContextType = 'normal' | 'energy_boost' | 'driving' | 'workout' | 'focus'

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
    contextType?: PlayContextType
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
    contextType?: PlayContextType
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
    | 'energy_boost'
    | 'unheard_explore'
    | 'hidden_gems'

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

export type StatsRange = '7d' | '30d' | 'month' | 'year' | 'all'

export type StatsDimension = 'songs' | 'artists' | 'albums'

export interface StatsTrendPoint {
    key: string
    label: string
    playedMs: number
    effectivePlays: number
}

export interface StatsOverview {
    range: StatsRange
    totalPlayedMs: number
    effectivePlays: number
    totalSessions: number
    uniqueSongs: number
    uniqueArtists: number
    uniqueAlbums: number
    activeDays: number
    currentStreakDays: number
    longestStreakDays: number
    avgCompletionRate: number
    peakHour: number | null
    trendSeries: StatsTrendPoint[]
    hourDistribution: number[]
    weekdayDistribution: number[]
}

export interface TopStatsSongItem {
    kind: 'songs'
    musicId: string
    music: Music | null
    playCount: number
    playedMs: number
    avgCompletionRate: number
}

export interface TopStatsArtistItem {
    kind: 'artists'
    artist: string
    playCount: number
    playedMs: number
    uniqueSongs: number
    coverAlbumId?: string
}

export interface TopStatsAlbumItem {
    kind: 'albums'
    albumId: string
    album: string
    artist: string
    playCount: number
    playedMs: number
    uniqueSongs: number
}

export type TopStatsItem = TopStatsSongItem | TopStatsArtistItem | TopStatsAlbumItem

export type PeriodReportType = 'month' | 'year'

export interface PeriodReportSummary {
    periodType: PeriodReportType
    periodKey: string
    totalPlayedMs: number
    effectivePlays: number
    uniqueSongs: number
    uniqueArtists: number
    activeDays: number
    longestStreakDays: number
    peakHour: number | null
    peakDay: {
        localDate: string
        playedMs: number
        effectivePlays: number
    } | null
    topSongs: TopStatsSongItem[]
    topArtists: TopStatsArtistItem[]
    topAlbums: TopStatsAlbumItem[]
    personaTags: string[]
    trendSeries: StatsTrendPoint[]
}
