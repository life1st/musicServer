import axios from 'axios'
import type { Album } from '../../types/Album'

export type CoverProviderName = 'netease' | 'itunes' | 'deezer'

export interface CoverCandidate {
    id: string;
    provider: CoverProviderName;
    title: string;
    subtitle?: string;
    imageUrl: string;
    previewUrl: string;
    width?: number;
    height?: number;
    score: number;
}

export interface CoverQueueStatus {
    queued: number;
    running: number;
    totalEnqueued: number;
    completed: number;
    succeeded: number;
    failed: number;
}

export const buildAlbumCoverSrc = (
    album: Pick<Album, 'albumId' | 'coverId' | 'coverFetchedAt'>,
    origin = '',
): string => {
    const version = album.coverId || (album.coverFetchedAt ? String(album.coverFetchedAt) : '')
    const base = `${origin}/file/album_cover/${encodeURIComponent(album.albumId)}`
    return version ? `${base}?v=${encodeURIComponent(version)}` : base
}

export const searchAlbumCoverCandidatesApi = (
    albumId: string,
    params?: { q?: string; artist?: string },
) => {
    return axios.get<{ query: string; artist: string; candidates: CoverCandidate[] }>(
        `/api/album/${encodeURIComponent(albumId)}/cover-candidates`,
        { params },
    )
}

export const applyAlbumCoverApi = (
    albumId: string,
    payload: { imageUrl?: string; covername?: string },
) => {
    return axios.post<{ status: boolean; album?: Album; error?: string }>(
        `/api/album/${encodeURIComponent(albumId)}/cover`,
        payload,
    )
}

export const batchFetchAlbumCoversApi = () => {
    return axios.post<{ status: boolean; queued: number; queue: CoverQueueStatus }>(
        '/api/albums/fetch-covers',
    )
}

export const getAlbumCoverFetchStatusApi = () => {
    return axios.get<CoverQueueStatus>('/api/albums/fetch-covers/status')
}

export const searchArtistCoverCandidatesApi = (
    artistIdOrName: string,
    params?: { q?: string },
) => {
    return axios.get<{ query: string; candidates: CoverCandidate[] }>(
        `/api/artist/${encodeURIComponent(artistIdOrName)}/cover-candidates`,
        { params },
    )
}

export const applyArtistCoverApi = (
    artistIdOrName: string,
    payload: { imageUrl?: string; covername?: string },
) => {
    return axios.post<{ status: boolean; artist?: any; error?: string }>(
        `/api/artist/${encodeURIComponent(artistIdOrName)}/cover`,
        payload,
    )
}

export const batchFetchArtistCoversApi = () => {
    return axios.post<{ status: boolean; queued: number; queue: CoverQueueStatus }>(
        '/api/artists/fetch-covers',
    )
}

export const getArtistCoverFetchStatusApi = () => {
    return axios.get<CoverQueueStatus>('/api/artists/fetch-covers/status')
}

export const uploadCoverFileApi = (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return axios.post<{ success: boolean; filename?: string; msg?: string }>(
        '/file/cover',
        form,
    )
}
