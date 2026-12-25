import type { Music } from '../../types/Music'
import type { PlayEvent, UserTrackStats } from '../../types/analytics'
import type { TrackSemanticsRecord } from '../../types/semantics'

export type TimeSlotKey = 'morning' | 'afternoon' | 'evening' | 'late_night'
export type TopPlayedRange = '7d' | '30d' | 'all'

export interface TimeSlotMeta {
    slot: TimeSlotKey
    title: string
    subtitle: string
    hours: number[]
}

export interface ScoredCandidate {
    music: Music
    score: number
    reason: string
}

export interface RecommendationContext {
    allMusics: Music[]
    trackStats: UserTrackStats[]
    recentEvents: PlayEvent[]
    now: number
    seed: number
    localHour: number
    limit?: number
    semanticsMap?: Map<string, TrackSemanticsRecord>
}

export interface RadioNextOptions {
    seedMusicIds: string[]
    recentPlayedIds?: string[]
    recentSkippedIds?: string[]
    excludeIds?: string[]
    limit?: number
    explorationRate?: number
}
