import axios from 'axios'
import { parseLrc, formatLrcTimestamp } from '../../shareCommon/lrcParser'
import { LyricProviderName, LyricSearchResult } from '../../types/Lyric'

export interface LyricQuery {
    title: string;
    artist?: string;
    album?: string;
}

export interface LyricProvider {
    name: LyricProviderName;
    search(query: LyricQuery): Promise<LyricSearchResult[]>;
    fetchBest(query: LyricQuery): Promise<string | null>;
}

export interface NeteaseFetchDetailedResult {
    lyric: string | null;
    detail?: string;
    httpStatus?: number;
    providerCode?: number;
    durationMs: number;
}

const REQUEST_TIMEOUT_MS = 5000
export const httpClient = axios.create({ timeout: REQUEST_TIMEOUT_MS })
const AUDIO_EXT_RE = /\.(mp3|flac|m4a|mp4|wav|ogg|aac|opus)$/i
const TRACK_PREFIX_RE = /^\d{1,3}\s*[._-]\s*(.+)$/
const ARTIST_TITLE_SPLIT_RE = /^(.+?)\s+-\s+(.+)$/
const CJK_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/
export const LRCLIB_BASE_URL = 'https://lrclib.net/api'
export const LRCLIB_USER_AGENT = 'musicServer/1.0.0 (https://github.com/life1st/musicServer)'

export const isOnlineDisabled = (): boolean => {
    return process.env.MUSIC_SERVER_DISABLE_ONLINE_LYRICS === '1'
}

export const isCjkQuery = (query: LyricQuery): boolean => {
    return CJK_RE.test(query.title || '') || CJK_RE.test(query.artist || '')
}

export const formatAxiosError = (err: unknown): { message: string; httpStatus?: number } => {
    if (axios.isAxiosError(err)) {
        const httpStatus = err.response?.status
        const code = err.code || ''
        const bodyMsg =
            typeof err.response?.data === 'object' && err.response?.data !== null
                ? (err.response.data as { msg?: unknown; message?: unknown }).msg ||
                  (err.response.data as { message?: unknown }).message
                : undefined
        const parts = [
            httpStatus ? `HTTP ${httpStatus}` : null,
            code ? `code=${code}` : null,
            err.message || null,
            typeof bodyMsg === 'string' && bodyMsg.trim() ? `body=${bodyMsg.trim()}` : null,
        ].filter(Boolean)
        return {
            message: parts.join(' | ') || 'axios request failed',
            httpStatus,
        }
    }
    return {
        message: err instanceof Error ? err.message : String(err),
    }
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

export const scoreCandidate = (query: LyricQuery, candidate: LyricSearchResult): number => {
    const titleScore = scoreTitleMatch(query.title, candidate.trackName)
    const artistScore = scoreArtistMatch(query.artist || '', candidate.artistName)
    const syncedBonus = candidate.synced ? 25 : 0
    return titleScore + artistScore + syncedBonus
}

export const pickBestCandidate = (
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

export const mergeSyncedTranslation = (primaryLrc: string, translatedLrc?: string): string => {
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
