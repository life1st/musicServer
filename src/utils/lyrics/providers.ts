import axios from 'axios'
import { parseLrc, formatLrcTimestamp } from '../../shareCommon/lrcParser'
import { LyricSearchResult } from '../../types/Lyric'

export interface LyricQuery {
    title: string;
    artist?: string;
    album?: string;
}

export interface LyricProvider {
    name: 'lrclib' | 'netease';
    search(query: LyricQuery): Promise<LyricSearchResult[]>;
    fetchBest(query: LyricQuery): Promise<string | null>;
}

const REQUEST_TIMEOUT_MS = 5000
const httpClient = axios.create({ timeout: REQUEST_TIMEOUT_MS })
const AUDIO_EXT_RE = /\.(mp3|flac|m4a|mp4|wav|ogg|aac|opus)$/i
const TRACK_PREFIX_RE = /^\d{1,3}\s*[._-]\s*(.+)$/
const ARTIST_TITLE_SPLIT_RE = /^(.+?)\s+-\s+(.+)$/
const LRCLIB_BASE_URL = 'https://lrclib.net/api'
const LRCLIB_USER_AGENT = 'musicServer/1.0.0 (https://github.com/life1st/musicServer)'

const isOnlineDisabled = (): boolean => {
    return process.env.MUSIC_SERVER_DISABLE_ONLINE_LYRICS === '1'
}

const normalizeCompare = (value?: string): string => {
    return (value || '')
        .toLowerCase()
        .replace(/[\s\-_.,'"()[\]{}（）【】]/g, '')
        .trim()
}

export const normalizeTrackQuery = (
    title?: string,
    artist?: string,
    album?: string,
): LyricQuery => {
    let cleanTitle = (title || '').trim().replace(AUDIO_EXT_RE, '').trim()
    let cleanArtist = (artist || '').trim()
    const cleanAlbum = (album || '').trim()

    const prefixMatch = TRACK_PREFIX_RE.exec(cleanTitle)
    if (prefixMatch && prefixMatch[1].trim()) {
        cleanTitle = prefixMatch[1].trim()
    }

    if (!cleanArtist) {
        const splitMatch = ARTIST_TITLE_SPLIT_RE.exec(cleanTitle)
        if (splitMatch) {
            cleanArtist = splitMatch[1].trim()
            cleanTitle = splitMatch[2].trim()
        }
    }

    return {
        title: cleanTitle,
        artist: cleanArtist,
        album: cleanAlbum,
    }
}

const scoreTitleMatch = (queryTitle: string, candidateTitle: string): number => {
    const q = normalizeCompare(queryTitle)
    const c = normalizeCompare(candidateTitle)
    if (!q || !c) return 0
    if (q === c) return 100
    if (c.includes(q) || q.includes(c)) return 65
    return 0
}

const scoreArtistMatch = (queryArtist: string, candidateArtist: string): number => {
    const q = normalizeCompare(queryArtist)
    const c = normalizeCompare(candidateArtist)
    if (!q || !c) return 0
    if (q === c) return 50
    if (c.includes(q) || q.includes(c)) return 30
    return 0
}

const scoreCandidate = (query: LyricQuery, candidate: LyricSearchResult): number => {
    const titleScore = scoreTitleMatch(query.title, candidate.trackName)
    const artistScore = scoreArtistMatch(query.artist || '', candidate.artistName)
    const syncedBonus = candidate.synced ? 25 : 0
    return titleScore + artistScore + syncedBonus
}

const pickBestCandidate = (
    query: LyricQuery,
    candidates: LyricSearchResult[],
): LyricSearchResult | null => {
    let best: LyricSearchResult | null = null
    let bestScore = -1

    for (const candidate of candidates) {
        const titleScore = scoreTitleMatch(query.title, candidate.trackName)
        if (titleScore < 65) continue
        const total = scoreCandidate(query, candidate)
        if (total > bestScore) {
            bestScore = total
            best = candidate
        }
    }

    return best
}

const mergeSyncedTranslation = (primaryLrc: string, translatedLrc?: string): string => {
    if (!translatedLrc || !translatedLrc.trim()) {
        return primaryLrc
    }
    const primary = parseLrc(primaryLrc)
    const translated = parseLrc(translatedLrc)
    if (!primary.synced || !translated.synced || translated.lines.length === 0) {
        return primaryLrc
    }

    const transMap = new Map<number, string>()
    for (const line of translated.lines) {
        const key = Math.round(line.time * 100)
        if (!transMap.has(key)) {
            transMap.set(key, line.text)
        }
    }

    const mergedLines: string[] = []
    for (const line of primary.lines) {
        const ts = formatLrcTimestamp(line.time)
        mergedLines.push(`${ts}${line.text}`)
        const key = Math.round(line.time * 100)
        const matched =
            transMap.get(key) ??
            transMap.get(key - 1) ??
            transMap.get(key + 1)
        if (matched && matched !== line.text) {
            mergedLines.push(`${ts}${matched}`)
        }
    }

    return mergedLines.join('\n')
}

export const lrclibProvider: LyricProvider = {
    name: 'lrclib',

    async search(query: LyricQuery): Promise<LyricSearchResult[]> {
        if (isOnlineDisabled()) {
            return []
        }
        const normalized = normalizeTrackQuery(query.title, query.artist, query.album)
        if (!normalized.title && !normalized.artist) {
            return []
        }

        const params: Record<string, string> = normalized.title
            ? { track_name: normalized.title }
            : { q: normalized.artist || '' }
        if (normalized.title && normalized.artist) {
            params.artist_name = normalized.artist
        }

        try {
            const { data } = await httpClient.get(`${LRCLIB_BASE_URL}/search`, {
                params,
                headers: { 'User-Agent': LRCLIB_USER_AGENT },
            })
            if (!Array.isArray(data)) {
                return []
            }

            const results: LyricSearchResult[] = []
            for (const item of data) {
                const syncedLyrics = typeof item?.syncedLyrics === 'string' && item.syncedLyrics.trim()
                    ? item.syncedLyrics
                    : undefined
                const plainLyrics = typeof item?.plainLyrics === 'string' && item.plainLyrics.trim()
                    ? item.plainLyrics
                    : undefined
                if (!syncedLyrics && !plainLyrics) continue

                results.push({
                    id: item.id,
                    trackName: String(item.trackName || item.name || ''),
                    artistName: String(item.artistName || ''),
                    albumName: item.albumName ? String(item.albumName) : undefined,
                    duration: typeof item.duration === 'number' ? item.duration : undefined,
                    synced: Boolean(syncedLyrics),
                    syncedLyrics,
                    plainLyrics,
                    provider: 'lrclib',
                })
            }

            results.sort((a, b) => scoreCandidate(normalized, b) - scoreCandidate(normalized, a))
            return results
        } catch {
            return []
        }
    },

    async fetchBest(query: LyricQuery): Promise<string | null> {
        if (isOnlineDisabled()) {
            return null
        }
        const normalized = normalizeTrackQuery(query.title, query.artist, query.album)
        if (!normalized.title) {
            return null
        }

        let fallbackPlain: string | null = null
        if (normalized.artist) {
            try {
                const params: Record<string, string> = {
                    track_name: normalized.title,
                    artist_name: normalized.artist,
                }
                if (normalized.album) {
                    params.album_name = normalized.album
                }
                const { data } = await httpClient.get(`${LRCLIB_BASE_URL}/get`, {
                    params,
                    headers: { 'User-Agent': LRCLIB_USER_AGENT },
                })
                if (typeof data?.syncedLyrics === 'string' && data.syncedLyrics.trim()) {
                    return data.syncedLyrics
                }
                if (typeof data?.plainLyrics === 'string' && data.plainLyrics.trim()) {
                    fallbackPlain = data.plainLyrics
                }
            } catch {
                // Fall through to search endpoint
            }
        }

        const results = await lrclibProvider.search(normalized)
        const best = pickBestCandidate(normalized, results)
        if (!best) {
            return fallbackPlain
        }
        return best.syncedLyrics || best.plainLyrics || fallbackPlain
    },
}

export const fetchNeteaseLyricById = async (id: string | number): Promise<string | null> => {
    if (isOnlineDisabled()) {
        return null
    }
    const cleanId = String(id ?? '').trim()
    if (!/^\d+$/.test(cleanId)) {
        return null
    }

    try {
        const { data } = await httpClient.get('https://music.163.com/api/song/lyric', {
            params: { id: cleanId, lv: 1, tv: 1 },
            headers: {
                Referer: 'https://music.163.com/',
                'User-Agent': 'Mozilla/5.0',
            },
        })

        const primaryLrc = typeof data?.lrc?.lyric === 'string' ? data.lrc.lyric : ''
        if (!primaryLrc.trim()) {
            return null
        }
        const translatedLrc = typeof data?.tlyric?.lyric === 'string' ? data.tlyric.lyric : undefined
        return mergeSyncedTranslation(primaryLrc, translatedLrc)
    } catch {
        return null
    }
}

export const neteaseProvider: LyricProvider = {
    name: 'netease',

    async search(query: LyricQuery): Promise<LyricSearchResult[]> {
        if (isOnlineDisabled()) {
            return []
        }
        const normalized = normalizeTrackQuery(query.title, query.artist, query.album)
        if (!normalized.title) {
            return []
        }

        try {
            const keyword = [normalized.title, normalized.artist].filter(Boolean).join(' ')
            const { data } = await httpClient.get('https://music.163.com/api/search/get', {
                params: { s: keyword, type: 1, limit: 5 },
                headers: {
                    Referer: 'https://music.163.com/',
                    'User-Agent': 'Mozilla/5.0',
                },
            })
            const songs = data?.result?.songs
            if (!Array.isArray(songs)) {
                return []
            }

            return songs.map((song: any) => ({
                id: song.id,
                trackName: String(song.name || ''),
                artistName: Array.isArray(song.artists)
                    ? song.artists.map((a: any) => a?.name).filter(Boolean).join(' / ')
                    : '',
                albumName: song.album?.name ? String(song.album.name) : undefined,
                duration: typeof song.duration === 'number' ? song.duration / 1000 : undefined,
                synced: false,
                provider: 'netease' as const,
            }))
        } catch {
            return []
        }
    },

    async fetchBest(query: LyricQuery): Promise<string | null> {
        if (isOnlineDisabled()) {
            return null
        }
        const normalized = normalizeTrackQuery(query.title, query.artist, query.album)
        if (!normalized.title) {
            return null
        }

        try {
            const candidates = await neteaseProvider.search(normalized)
            const best = pickBestCandidate(normalized, candidates)
            if (!best) {
                return null
            }

            return await fetchNeteaseLyricById(best.id)
        } catch {
            return null
        }
    },
}

export const searchOnlineLyrics = async (query: LyricQuery): Promise<LyricSearchResult[]> => {
    if (isOnlineDisabled()) {
        return []
    }
    const normalized = normalizeTrackQuery(query.title, query.artist, query.album)
    const settled = await Promise.allSettled([
        lrclibProvider.search(normalized),
        neteaseProvider.search(normalized),
    ])

    const merged: LyricSearchResult[] = []
    const seen = new Set<string>()
    for (const item of settled) {
        if (item.status !== 'fulfilled' || !Array.isArray(item.value)) {
            continue
        }
        for (const result of item.value) {
            const key = `${result.provider}:${result.id}`
            if (!seen.has(key)) {
                seen.add(key)
                merged.push(result)
            }
        }
    }

    merged.sort((a, b) => scoreCandidate(normalized, b) - scoreCandidate(normalized, a))
    return merged
}

export const fetchOnlineLyric = async (query: LyricQuery): Promise<string | null> => {
    if (isOnlineDisabled()) {
        return null
    }

    const fromLrclib = await lrclibProvider.fetchBest(query)
    if (fromLrclib && fromLrclib.trim()) {
        return fromLrclib
    }

    const fromNetease = await neteaseProvider.fetchBest(query)
    if (fromNetease && fromNetease.trim()) {
        return fromNetease
    }

    return null
}
