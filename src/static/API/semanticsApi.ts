import axios from 'axios'
import type { Music } from '../../types/Music'
import type { SemanticCoverageStats, TrackSemanticsCore, TrackSemanticsRecord } from '../../types/semantics'

export type SemanticFilterStatus =
    | 'missing'
    | 'untagged'
    | 'low_confidence'
    | 'stale'
    | 'manual'
    | 'all'

export type SemanticItemStatus = 'untagged' | 'low_confidence' | 'stale' | 'manual' | 'ok'

export interface TaxonomyOption {
    value: string
    label: string
}

export interface SemanticTaxonomy {
    primaryGenres: TaxonomyOption[]
    subGenres: TaxonomyOption[]
    moods: TaxonomyOption[]
    scenes: TaxonomyOption[]
    languages: TaxonomyOption[]
    vocalTypes: TaxonomyOption[]
    eras: TaxonomyOption[]
}

export interface SemanticStatsResponse {
    stats: SemanticCoverageStats & { missingCount: number }
    taxonomy: SemanticTaxonomy
}

export interface SemanticTrackItem {
    music: Music
    semantics: TrackSemanticsRecord | null
    status: SemanticItemStatus
}

export interface SemanticTracksResponse {
    total: number
    page: number
    limit: number
    items: SemanticTrackItem[]
}

export async function getSemanticsStats(): Promise<SemanticStatsResponse> {
    const { data } = await axios.get<SemanticStatsResponse>('/api/semantics/stats')
    return data
}

export async function getSemanticsTracks(params: {
    status?: SemanticFilterStatus
    q?: string
    page?: number
    limit?: number
}): Promise<SemanticTracksResponse> {
    const { data } = await axios.get<SemanticTracksResponse>('/api/semantics/tracks', {
        params,
    })
    return data
}

export async function saveManualTrackSemantics(
    musicId: string,
    payload: Omit<TrackSemanticsCore, 'confidence'>
): Promise<TrackSemanticsRecord> {
    const { data } = await axios.put<{ ok: boolean; semantics: TrackSemanticsRecord }>(
        `/api/semantics/tracks/${encodeURIComponent(musicId)}`,
        payload
    )
    return data.semantics
}

export async function deleteTrackSemantics(musicId: string): Promise<number> {
    const { data } = await axios.delete<{ ok: boolean; removed: number }>(
        `/api/semantics/tracks/${encodeURIComponent(musicId)}`
    )
    return data.removed ?? 0
}

export type AutoTagJobPhase = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled'
export type AutoTagJobScope = 'untagged_stale' | 'missing'

export interface AutoTagJobStatus {
    phase: AutoTagJobPhase
    jobId: string | null
    configured: boolean
    model: string
    scope: AutoTagJobScope
    startedAt: number | null
    finishedAt: number | null
    totalTracks: number
    totalBatches: number
    completedBatches: number
    upserted: number
    skippedManual: number
    invalidCount: number
    failedBatches: number
    lastMessage: string
    error: string | null
}

export async function getAutoTagStatus(): Promise<AutoTagJobStatus> {
    const { data } = await axios.get<AutoTagJobStatus>('/api/semantics/auto-tag/status')
    return data
}

export async function startAutoTag(options?: {
    scope?: AutoTagJobScope
    batchSize?: number
    concurrency?: number
    withLyrics?: boolean
}): Promise<{
    ok: boolean
    started?: boolean
    reason?: string
    error?: string
    status: AutoTagJobStatus
}> {
    const { data } = await axios.post('/api/semantics/auto-tag/start', options ?? {})
    return data
}

export async function cancelAutoTag(): Promise<{ ok: boolean; status: AutoTagJobStatus }> {
    const { data } = await axios.post<{ ok: boolean; status: AutoTagJobStatus }>(
        '/api/semantics/auto-tag/cancel'
    )
    return data
}
