import axios from 'axios'
import type { Album, AlbumSort } from '../../types/Album'
import type { LibrarySort, Music } from '../../types/Music'
import type { LibraryTask, PrunePreview, TaskKind } from '../../types/libraryTask'

export type {
    LibraryTask,
    PrunePreview,
    TaskError,
    TaskKind,
    TaskLogEntry,
    TaskLogLevel,
    TaskProgress,
    TaskSnapshot,
    TaskState,
    TaskSummary,
    TaskTrigger,
} from '../../types/libraryTask'

export interface ScanConfig {
    skipExist?: boolean;
    skipDeleted?: boolean;
    checkModified?: boolean;
    pruneMissing?: boolean;
    pruneOnly?: boolean;
    dirConcurrency?: number;
    statConcurrency?: number;
}

export type ScanLogLevel = 'info' | 'warn' | 'error'

export interface ScanLogEntry {
    id: number;
    scanId: string;
    ts: number;
    level: ScanLogLevel;
    phase: 'idle' | 'discovering' | 'parsing' | 'pruning' | 'compacting';
    message: string;
    path?: string;
}

export const LIBRARY_TASK_EVENTS_URL = '/api/library/tasks/events'

export interface ScanStatus {
    scanId: string | null;
    isScanning: boolean;
    phase: 'idle' | 'discovering' | 'parsing' | 'pruning' | 'compacting';
    discovered: number;
    queued: number;
    processed: number;
    added: number;
    updated: number;
    skipped: number;
    pruned: number;
    failed: number;
    workerCount: number;
    startedAt: number | null;
    lastFinishedAt: number | null;
    lastDurationMs: number | null;
    waiting: string[];
    errors: Array<{ path: string; error: string }>;
}

export const startLibraryTask = (kind: TaskKind) => {
    return axios.post<{ task: LibraryTask }>('/api/library/tasks', { kind })
}

export const abortLibraryTask = (taskId: string) => {
    return axios.post<{ task: LibraryTask }>(`/api/library/tasks/${encodeURIComponent(taskId)}/abort`)
}

export const getLibraryTasks = () => {
    return axios.get<{ current: LibraryTask | null; last: LibraryTask | null }>('/api/library/tasks/current')
}

export const getPrunePreview = () => {
    return axios.get<PrunePreview>('/api/library/prune-preview')
}

export const getLibrary = (pageNum: number, sort: LibrarySort = 'default') => {
    const url = '/api/music_list/' + pageNum

    return axios.get<Music[]>(url, sort !== 'default' ? { params: { sort } } : undefined)
}

export const scanLibrary = (config?: ScanConfig) => {
    const url = '/api/scan'

    return axios.post(url, config)
}

export const getScanStatus = () => {
    return axios.get<ScanStatus>('/api/scan/status')
}

export const scanAlbumsFromMusic = () => {
    const url = '/api/album_scan'

    return axios.post(url)
}

export const updateMeta = (id, tags) => {
    const url = '/api/music_meta/' + id

    return axios.post(url, tags)
}

export const getMusicMeta = (id) => {
    const url = '/api/music_meta/' + id

    return axios.get<{
        music: Music,
        size: string,
    }>(url)
}

export const searchMusic = (q: string, pageNum: number = 0) => {
    const url = `/api/search_music`

    return axios.get<Music[]>(url, { params: { q, pageNum } })
}

export const deleteMusic = (id: string) => {
    const url = '/api/music/' + id

    return axios.delete(url)
}

export const getAlbums = (pageNum: number = 0, sort: AlbumSort = 'default') => {
    const url = `/api/album_list/${pageNum}`

    return axios.get<Album[]>(url, sort !== 'default' ? { params: { sort } } : undefined)
}

export const getAlbumDetail = (id: string, needSongs = true) => {
    const url = '/api/album/' + id

    return axios.get(url, { params: { needSongs } })
}

export const updateAlbumDetail = (id: string, albumDetail: Album) => {
    const url = '/api/album/' + id
    return axios.post(url, albumDetail)
}

export const searchAlbum = (q: string, pageNum: number = 0, sort: AlbumSort = 'default') => {
    const url = '/api/search_album'
    const params: Record<string, string | number> = { q, pageNum }
    if (sort !== 'default') {
        params.sort = sort
    }
    return axios.get<Album[]>(url, { params })
}

export * from './lyricsApi'
export * from './coverApi'
