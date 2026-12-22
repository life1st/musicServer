import axios from 'axios'
import type { Music } from '../../types/Music'
import type {
    HydratedPlayEvent,
    PeriodReportSummary,
    PeriodReportType,
    RecommendationScene,
    StatsDimension,
    StatsOverview,
    StatsRange,
    TopStatsItem,
    UnifiedPlaylist,
} from '../../types/analytics'

function getLocalDateAndHour() {
    const now = new Date()
    const localDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
    const localHour = now.getHours()
    return { localDate, localHour }
}

export async function getRecommendationsOverview(): Promise<UnifiedPlaylist[]> {
    const { localDate, localHour } = getLocalDateAndHour()
    const { data } = await axios.get<{ list?: UnifiedPlaylist[] }>('/api/recommendations/overview', {
        params: { localDate, localHour },
    })
    return Array.isArray(data?.list) ? data.list : []
}

export async function getPinnedRecommendations(): Promise<UnifiedPlaylist[]> {
    const { localDate, localHour } = getLocalDateAndHour()
    const { data } = await axios.get<{ list?: UnifiedPlaylist[] }>('/api/recommendations/pinned', {
        params: { localDate, localHour },
    })
    return Array.isArray(data?.list) ? data.list : []
}

export async function getRecommendationPlaylist(
    scene: RecommendationScene,
    options?: { range?: '7d' | '30d' | 'all'; refresh?: boolean; limit?: number }
): Promise<UnifiedPlaylist | null> {
    const { localDate, localHour } = getLocalDateAndHour()
    const { data } = await axios.get<{ playlist?: UnifiedPlaylist }>(
        `/api/recommendations/${encodeURIComponent(scene)}`,
        {
            params: {
                localDate,
                localHour,
                ...(options?.range ? { range: options.range } : {}),
                ...(options?.refresh ? { refresh: 'true' } : {}),
                ...(typeof options?.limit === 'number' ? { limit: options.limit } : {}),
            },
        }
    )
    return data?.playlist ?? null
}

export async function pinRecommendation(scene: RecommendationScene) {
    const { data } = await axios.post(`/api/recommendations/${encodeURIComponent(scene)}/pin`)
    return data
}

export async function unpinRecommendation(scene: RecommendationScene) {
    const { data } = await axios.delete(`/api/recommendations/${encodeURIComponent(scene)}/pin`)
    return data
}

export async function getPlayEvents(params?: {
    page?: number
    limit?: number
    musicId?: string
}): Promise<{ list: HydratedPlayEvent[]; total: number; page: number; limit: number }> {
    const { data } = await axios.get('/api/play-events', { params })
    return {
        list: Array.isArray(data?.list) ? data.list : [],
        total: Number(data?.total ?? 0),
        page: Number(data?.page ?? 0),
        limit: Number(data?.limit ?? 30),
    }
}

export async function deletePlayEvent(eventId: string): Promise<{ deleted: boolean }> {
    const { data } = await axios.delete(`/api/play-events/${encodeURIComponent(eventId)}`)
    return { deleted: Boolean(data?.deleted) }
}

export async function clearPlayEvents(params: { all?: boolean; before?: number }): Promise<{ deletedCount: number }> {
    const { data } = await axios.delete('/api/play-events', { params })
    return { deletedCount: Number(data?.deletedCount ?? 0) }
}

export async function getStatsOverview(range: StatsRange = '30d'): Promise<StatsOverview> {
    const { localDate } = getLocalDateAndHour()
    const { data } = await axios.get<{ overview: StatsOverview }>('/api/stats/overview', {
        params: { range, localDate },
    })
    return data.overview
}

export async function getStatsTop(
    dimension: StatsDimension,
    range: StatsRange = '30d',
    limit = 20
): Promise<TopStatsItem[]> {
    const { localDate } = getLocalDateAndHour()
    const { data } = await axios.get<{ list?: TopStatsItem[] }>('/api/stats/top', {
        params: { dimension, range, limit, localDate },
    })
    return Array.isArray(data?.list) ? data.list : []
}

export async function getReportPeriods(): Promise<{ months: string[]; years: string[] }> {
    const { localDate } = getLocalDateAndHour()
    const { data } = await axios.get<{ months?: string[]; years?: string[] }>('/api/reports/periods', {
        params: { localDate },
    })
    return {
        months: Array.isArray(data?.months) ? data.months : [],
        years: Array.isArray(data?.years) ? data.years : [],
    }
}

export async function getReportSummary(
    type: PeriodReportType,
    period: string
): Promise<PeriodReportSummary> {
    const { data } = await axios.get<{ report: PeriodReportSummary }>('/api/reports/summary', {
        params: { type, period },
    })
    return data.report
}

export interface RadioNextPayload {
    seedMusicIds: string[]
    recentPlayedIds?: string[]
    recentSkippedIds?: string[]
    excludeIds?: string[]
    limit?: number
    explorationRate?: number
}

export interface RadioNextResponse {
    songs: Music[]
    songReasons: Record<string, string>
}

export async function getRadioNext(payload: RadioNextPayload): Promise<RadioNextResponse> {
    const { localHour } = getLocalDateAndHour()
    const { data } = await axios.post<RadioNextResponse>('/api/recommendations/radio-next', {
        ...payload,
        localHour,
    })
    return {
        songs: Array.isArray(data?.songs) ? data.songs : [],
        songReasons: data?.songReasons && typeof data.songReasons === 'object' ? data.songReasons : {},
    }
}

export function formatDurationZh(ms: number): string {
    const totalMin = Math.floor(ms / 60_000)
    if (totalMin < 60) return `${Math.max(0, totalMin)} 分钟`
    const h = Math.floor(totalMin / 60)
    const m = totalMin % 60
    return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`
}
