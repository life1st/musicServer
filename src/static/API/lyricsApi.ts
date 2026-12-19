import axios from 'axios'
import { LyricResponse, LyricSearchResult } from '../../types/Lyric'

export const getLyric = (
    musicId: string,
    options?: {
        refresh?: boolean;
        signal?: AbortSignal;
    },
) => {
    const url = `/api/lyric/${encodeURIComponent(musicId)}`
    return axios.get<LyricResponse>(url, {
        params: options?.refresh ? { refresh: 1 } : undefined,
        signal: options?.signal,
    })
}

export const saveLyric = (musicId: string, text: string) => {
    const url = `/api/lyric/${encodeURIComponent(musicId)}`
    return axios.post<LyricResponse>(url, { text })
}

export const searchLyrics = (params: {
    name: string;
    artist?: string;
    album?: string;
}) => {
    return axios.get<LyricSearchResult[]>('/api/lyrics/search', { params })
}
