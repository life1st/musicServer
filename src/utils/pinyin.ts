import pinyin from 'pinyinlite'
import type { Album, AlbumSort } from '../types/Album'
import type { LibrarySort, Music } from '../types/Music'

export const VALID_LIBRARY_SORTS: ReadonlySet<LibrarySort> = new Set<LibrarySort>([
    'default',
    'latest',
    'pinyin',
    'artist',
    'year',
])

export const parseLibrarySort = (raw: unknown): LibrarySort => {
    const val = Array.isArray(raw) ? raw[0] : raw
    if (typeof val === 'string' && VALID_LIBRARY_SORTS.has(val as LibrarySort)) {
        return val as LibrarySort
    }
    return 'default'
}

export const parseAlbumSort = (raw: unknown): AlbumSort => {
    return parseLibrarySort(raw)
}

export const computePinyin = (text: string): string => {
    if (!text) return ''
    try {
        return pinyin(text)
            .reduce((acc: string, cur: string[]) => {
                if (!Array.isArray(cur) || cur.length === 0) return acc
                const sorted = [...cur].sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0))
                return acc + (sorted[0] || '')
            }, '')
            .toLowerCase()
            .trim()
    } catch {
        return text.toLowerCase().trim()
    }
}

export const parseYearNumber = (year: unknown): number => {
    if (typeof year === 'number') {
        return Number.isFinite(year) && year > 0 ? Math.floor(year) : 0
    }
    if (typeof year !== 'string') return 0
    const match = year.trim().match(/\d{4}/)
    if (!match) return 0
    const parsed = Number(match[0])
    return Number.isFinite(parsed) ? parsed : 0
}

const compareNonEmptyAsc = (a: string, b: string): number => {
    if (a === b) return 0
    if (!a) return 1
    if (!b) return -1
    return a.localeCompare(b)
}

export const getMusicTimestamp = (doc: Pick<Music, 'addedAt' | 'mtimeMs'>): number => {
    if (typeof doc.addedAt === 'number' && Number.isFinite(doc.addedAt) && doc.addedAt > 0) {
        return doc.addedAt
    }
    if (typeof doc.mtimeMs === 'number' && Number.isFinite(doc.mtimeMs) && doc.mtimeMs > 0) {
        return doc.mtimeMs
    }
    return 0
}

export interface TrackTimestampIndex {
    byTrackId: Map<string, number>;
    byAlbumId: Map<string, number>;
}

export const buildTrackTimestampIndex = (
    tracks: ReadonlyArray<Pick<Music, 'id' | 'albumId' | 'addedAt' | 'mtimeMs'>>,
): TrackTimestampIndex => {
    const byTrackId = new Map<string, number>()
    const byAlbumId = new Map<string, number>()
    for (const track of tracks) {
        const ts = getMusicTimestamp(track)
        if (track.id) {
            const prev = byTrackId.get(track.id)
            if (prev === undefined || ts > prev) {
                byTrackId.set(track.id, ts)
            }
        }
        if (track.albumId) {
            const prev = byAlbumId.get(track.albumId)
            if (prev === undefined || ts > prev) {
                byAlbumId.set(track.albumId, ts)
            }
        }
    }
    return { byTrackId, byAlbumId }
}

export const resolveAlbumTrackTimestamp = (
    album: Pick<Album, 'albumId' | 'musicIds'>,
    index: TrackTimestampIndex,
): { found: boolean; timestamp: number } => {
    let found = false
    let latest = 0
    if (index.byAlbumId.has(album.albumId)) {
        found = true
        latest = index.byAlbumId.get(album.albumId) ?? 0
    }
    if (Array.isArray(album.musicIds)) {
        for (const id of album.musicIds) {
            if (!index.byTrackId.has(id)) continue
            found = true
            const ts = index.byTrackId.get(id) ?? 0
            if (ts > latest) {
                latest = ts
            }
        }
    }
    return { found, timestamp: latest }
}

export const sortMusicDocs = <T extends Music>(docs: T[], sort: LibrarySort): T[] => {
    if (sort === 'default' || docs.length <= 1) {
        return docs.slice()
    }

    if (sort === 'latest') {
        return docs.slice().sort((a, b) => {
            const diff = getMusicTimestamp(b) - getMusicTimestamp(a)
            if (diff !== 0) return diff
            return (a.id || '').localeCompare(b.id || '')
        })
    }

    const titleKeyCache = new Map<string, string>()
    const getTitleKey = (doc: T): string => {
        if (doc.titlePinyin) return doc.titlePinyin
        const cached = titleKeyCache.get(doc.id)
        if (cached !== undefined) return cached
        const computed = computePinyin(doc.title || '')
        titleKeyCache.set(doc.id, computed)
        return computed
    }

    if (sort === 'pinyin') {
        return docs.slice().sort((a, b) => {
            const cmp = compareNonEmptyAsc(getTitleKey(a), getTitleKey(b))
            if (cmp !== 0) return cmp
            return (a.id || '').localeCompare(b.id || '')
        })
    }

    if (sort === 'artist') {
        const artistKeyCache = new Map<string, string>()
        const getArtistKey = (doc: T): string => {
            if (doc.artistPinyin) return doc.artistPinyin
            const cached = artistKeyCache.get(doc.id)
            if (cached !== undefined) return cached
            const computed = computePinyin(doc.artist || '')
            artistKeyCache.set(doc.id, computed)
            return computed
        }

        return docs.slice().sort((a, b) => {
            const artistCmp = compareNonEmptyAsc(getArtistKey(a), getArtistKey(b))
            if (artistCmp !== 0) return artistCmp
            const albumCmp = compareNonEmptyAsc((a.album || '').toLowerCase(), (b.album || '').toLowerCase())
            if (albumCmp !== 0) return albumCmp
            const titleCmp = compareNonEmptyAsc(getTitleKey(a), getTitleKey(b))
            if (titleCmp !== 0) return titleCmp
            return (a.id || '').localeCompare(b.id || '')
        })
    }

    if (sort === 'year') {
        return docs.slice().sort((a, b) => {
            const diff = parseYearNumber(b.year) - parseYearNumber(a.year)
            if (diff !== 0) return diff
            const titleCmp = compareNonEmptyAsc(getTitleKey(a), getTitleKey(b))
            if (titleCmp !== 0) return titleCmp
            return (a.id || '').localeCompare(b.id || '')
        })
    }

    return docs.slice()
}

const getAlbumTimestamp = (doc: Pick<Album, 'addedAt'>): number => {
    if (typeof doc.addedAt === 'number' && Number.isFinite(doc.addedAt)) {
        return doc.addedAt
    }
    return 0
}

export const sortAlbumDocs = <T extends Album>(docs: T[], sort: AlbumSort): T[] => {
    if (sort === 'default' || docs.length <= 1) {
        return docs.slice()
    }

    if (sort === 'latest') {
        return docs.slice().sort((a, b) => {
            const diff = getAlbumTimestamp(b) - getAlbumTimestamp(a)
            if (diff !== 0) return diff
            return (a.albumId || '').localeCompare(b.albumId || '')
        })
    }

    const nameKeyCache = new Map<string, string>()
    const getNameKey = (doc: T): string => {
        if (doc.namePinyin) return doc.namePinyin
        const cached = nameKeyCache.get(doc.albumId)
        if (cached !== undefined) return cached
        const computed = computePinyin(doc.name || '')
        nameKeyCache.set(doc.albumId, computed)
        return computed
    }

    if (sort === 'pinyin') {
        return docs.slice().sort((a, b) => {
            const cmp = compareNonEmptyAsc(getNameKey(a), getNameKey(b))
            if (cmp !== 0) return cmp
            return (a.albumId || '').localeCompare(b.albumId || '')
        })
    }

    if (sort === 'artist') {
        const artistKeyCache = new Map<string, string>()
        const getArtistKey = (doc: T): string => {
            if (doc.artistPinyin) return doc.artistPinyin
            const cached = artistKeyCache.get(doc.albumId)
            if (cached !== undefined) return cached
            const computed = computePinyin(doc.albumArtist || doc.artist || '')
            artistKeyCache.set(doc.albumId, computed)
            return computed
        }

        return docs.slice().sort((a, b) => {
            const artistCmp = compareNonEmptyAsc(getArtistKey(a), getArtistKey(b))
            if (artistCmp !== 0) return artistCmp
            const yearDiff = parseYearNumber(b.year) - parseYearNumber(a.year)
            if (yearDiff !== 0) return yearDiff
            const nameCmp = compareNonEmptyAsc(getNameKey(a), getNameKey(b))
            if (nameCmp !== 0) return nameCmp
            return (a.albumId || '').localeCompare(b.albumId || '')
        })
    }

    if (sort === 'year') {
        return docs.slice().sort((a, b) => {
            const diff = parseYearNumber(b.year) - parseYearNumber(a.year)
            if (diff !== 0) return diff
            const nameCmp = compareNonEmptyAsc(getNameKey(a), getNameKey(b))
            if (nameCmp !== 0) return nameCmp
            return (a.albumId || '').localeCompare(b.albumId || '')
        })
    }

    return docs.slice()
}
