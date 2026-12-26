import {
    LyricProviderDiagnostic,
    LyricSearchResult,
    LyricSearchWithMetaResponse,
} from '../../types/Lyric'
import {
    formatAxiosError,
    httpClient,
    isCjkQuery,
    isOnlineDisabled,
    LRCLIB_BASE_URL,
    LRCLIB_USER_AGENT,
    LyricProvider,
    LyricQuery,
    mergeSyncedTranslation,
    NeteaseFetchDetailedResult,
    normalizeTrackQuery,
    pickBestCandidate,
    scoreCandidate,
} from './providerHelpers'

export {
    LyricProvider,
    LyricQuery,
    NeteaseFetchDetailedResult,
    normalizeTrackQuery,
}

const searchLrclibWithDiag = async (
    query: LyricQuery,
): Promise<{ items: LyricSearchResult[]; diagnostic: LyricProviderDiagnostic }> => {
    const startedAt = Date.now()
    if (isOnlineDisabled()) {
        return {
            items: [],
            diagnostic: {
                provider: 'lrclib',
                ok: true,
                count: 0,
                durationMs: 0,
                error: 'online lyrics disabled',
            },
        }
    }
    const normalized = normalizeTrackQuery(query.title, query.artist, query.album)
    if (!normalized.title && !normalized.artist) {
        return {
            items: [],
            diagnostic: { provider: 'lrclib', ok: true, count: 0, durationMs: 0 },
        }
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
            const detail = `unexpected lrclib search response type: ${typeof data}`
            console.warn('[lyrics][lrclib] search invalid response:', detail)
            return {
                items: [],
                diagnostic: {
                    provider: 'lrclib',
                    ok: false,
                    count: 0,
                    durationMs: Date.now() - startedAt,
                    error: detail,
                },
            }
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
        return {
            items: results,
            diagnostic: {
                provider: 'lrclib',
                ok: true,
                count: results.length,
                durationMs: Date.now() - startedAt,
            },
        }
    } catch (err) {
        const formatted = formatAxiosError(err)
        console.warn('[lyrics][lrclib] search failed:', formatted.message)
        return {
            items: [],
            diagnostic: {
                provider: 'lrclib',
                ok: false,
                count: 0,
                durationMs: Date.now() - startedAt,
                error: formatted.message,
                httpStatus: formatted.httpStatus,
            },
        }
    }
}

export const lrclibProvider: LyricProvider = {
    name: 'lrclib',

    async search(query: LyricQuery): Promise<LyricSearchResult[]> {
        const { items } = await searchLrclibWithDiag(query)
        return items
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
            } catch {}
        }

        const results = await lrclibProvider.search(normalized)
        const best = pickBestCandidate(normalized, results)
        if (!best) {
            return fallbackPlain
        }
        return best.syncedLyrics || best.plainLyrics || fallbackPlain
    },
}

export const fetchNeteaseLyricDetailed = async (
    id: string | number,
): Promise<NeteaseFetchDetailedResult> => {
    const startedAt = Date.now()
    if (isOnlineDisabled()) {
        return { lyric: null, detail: 'online lyrics disabled', durationMs: 0 }
    }
    const cleanId = String(id ?? '').trim()
    if (!/^\d+$/.test(cleanId)) {
        return { lyric: null, detail: `invalid netease song id: ${cleanId}`, durationMs: 0 }
    }

    try {
        const { data, status } = await httpClient.get('https://music.163.com/api/song/lyric', {
            params: { id: cleanId, lv: 1, tv: 1 },
            headers: {
                Referer: 'https://music.163.com/',
                'User-Agent': 'Mozilla/5.0',
            },
        })

        const providerCode = typeof data?.code === 'number' ? data.code : undefined
        const primaryLrc = typeof data?.lrc?.lyric === 'string' ? data.lrc.lyric : ''
        if (!primaryLrc.trim()) {
            const flags = [
                providerCode !== undefined ? `code=${providerCode}` : null,
                typeof data?.msg === 'string' && data.msg ? `msg=${data.msg}` : null,
                typeof data?.message === 'string' && data.message ? `message=${data.message}` : null,
                data?.nolyric ? 'nolyric=true' : null,
                data?.uncollected ? 'uncollected=true' : null,
                data?.needDesc ? 'needDesc=true' : null,
                !data?.lrc ? 'lrc=missing' : 'lrc.lyric=empty',
            ].filter(Boolean)
            const detail = `netease lyric empty (${flags.join(', ')})`
            const durationMs = Date.now() - startedAt
            console.warn('[lyrics][netease] fetchById empty:', { id: cleanId, detail, durationMs })
            return {
                lyric: null,
                detail,
                httpStatus: status,
                providerCode,
                durationMs,
            }
        }
        const translatedLrc = typeof data?.tlyric?.lyric === 'string' ? data.tlyric.lyric : undefined
        return {
            lyric: mergeSyncedTranslation(primaryLrc, translatedLrc),
            httpStatus: status,
            providerCode,
            durationMs: Date.now() - startedAt,
        }
    } catch (err) {
        const formatted = formatAxiosError(err)
        const durationMs = Date.now() - startedAt
        console.warn('[lyrics][netease] fetchById failed:', {
            id: cleanId,
            error: formatted.message,
            durationMs,
        })
        return {
            lyric: null,
            detail: formatted.message,
            httpStatus: formatted.httpStatus,
            durationMs,
        }
    }
}

export const fetchNeteaseLyricById = async (id: string | number): Promise<string | null> => {
    const result = await fetchNeteaseLyricDetailed(id)
    return result.lyric
}

const extractNeteaseErrorMessage = (data: { msg?: unknown; message?: unknown } | undefined): string => {
    if (typeof data?.msg === 'string') return data.msg
    if (typeof data?.message === 'string') return data.message
    return ''
}

const searchNeteaseWithDiag = async (
    query: LyricQuery,
): Promise<{ items: LyricSearchResult[]; diagnostic: LyricProviderDiagnostic }> => {
    const startedAt = Date.now()
    if (isOnlineDisabled()) {
        return {
            items: [],
            diagnostic: {
                provider: 'netease',
                ok: true,
                count: 0,
                durationMs: 0,
                error: 'online lyrics disabled',
            },
        }
    }
    const normalized = normalizeTrackQuery(query.title, query.artist, query.album)
    if (!normalized.title) {
        return {
            items: [],
            diagnostic: { provider: 'netease', ok: true, count: 0, durationMs: 0 },
        }
    }

    try {
        const keyword = [normalized.title, normalized.artist].filter(Boolean).join(' ')
        const { data, status } = await httpClient.get('https://music.163.com/api/search/get', {
            params: { s: keyword, type: 1, limit: 8 },
            headers: {
                Referer: 'https://music.163.com/',
                'User-Agent': 'Mozilla/5.0',
            },
        })
        const providerCode = typeof data?.code === 'number' ? data.code : undefined
        if (providerCode !== undefined && providerCode !== 200) {
            const msg = extractNeteaseErrorMessage(data)
            const detail = `netease search code=${providerCode}${msg ? ` msg=${msg}` : ''}`
            console.warn('[lyrics][netease] search error code:', { keyword, detail })
            return {
                items: [],
                diagnostic: {
                    provider: 'netease',
                    ok: false,
                    count: 0,
                    durationMs: Date.now() - startedAt,
                    error: detail,
                    httpStatus: status,
                    providerCode,
                },
            }
        }

        const songs = data?.result?.songs
        if (!Array.isArray(songs)) {
            return {
                items: [],
                diagnostic: {
                    provider: 'netease',
                    ok: true,
                    count: 0,
                    durationMs: Date.now() - startedAt,
                    httpStatus: status,
                    providerCode,
                },
            }
        }

        const items = songs.map((song: any) => ({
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

        return {
            items,
            diagnostic: {
                provider: 'netease',
                ok: true,
                count: items.length,
                durationMs: Date.now() - startedAt,
                httpStatus: status,
                providerCode,
            },
        }
    } catch (err) {
        const formatted = formatAxiosError(err)
        console.warn('[lyrics][netease] search failed:', formatted.message)
        return {
            items: [],
            diagnostic: {
                provider: 'netease',
                ok: false,
                count: 0,
                durationMs: Date.now() - startedAt,
                error: formatted.message,
                httpStatus: formatted.httpStatus,
            },
        }
    }
}

export const neteaseProvider: LyricProvider = {
    name: 'netease',

    async search(query: LyricQuery): Promise<LyricSearchResult[]> {
        const { items } = await searchNeteaseWithDiag(query)
        return items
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

export const searchOnlineLyricsWithMeta = async (
    query: LyricQuery,
): Promise<LyricSearchWithMetaResponse> => {
    if (isOnlineDisabled()) {
        return {
            items: [],
            providers: {
                lrclib: { provider: 'lrclib', ok: true, count: 0, durationMs: 0, error: 'online lyrics disabled' },
                netease: { provider: 'netease', ok: true, count: 0, durationMs: 0, error: 'online lyrics disabled' },
            },
        }
    }
    const normalized = normalizeTrackQuery(query.title, query.artist, query.album)
    const [lrclibRes, neteaseRes] = await Promise.all([
        searchLrclibWithDiag(normalized),
        searchNeteaseWithDiag(normalized),
    ])

    const merged: LyricSearchResult[] = []
    const seen = new Set<string>()
    for (const list of [lrclibRes.items, neteaseRes.items]) {
        for (const result of list) {
            const key = `${result.provider}:${result.id}`
            if (!seen.has(key)) {
                seen.add(key)
                merged.push(result)
            }
        }
    }

    merged.sort((a, b) => scoreCandidate(normalized, b) - scoreCandidate(normalized, a))
    return {
        items: merged,
        providers: {
            lrclib: lrclibRes.diagnostic,
            netease: neteaseRes.diagnostic,
        },
    }
}

export const searchOnlineLyrics = async (query: LyricQuery): Promise<LyricSearchResult[]> => {
    const { items } = await searchOnlineLyricsWithMeta(query)
    return items
}

export const fetchOnlineLyric = async (query: LyricQuery): Promise<string | null> => {
    if (isOnlineDisabled()) {
        return null
    }

    const preferNetease = isCjkQuery(query)
    const orderedProviders: LyricProvider[] = preferNetease
        ? [neteaseProvider, lrclibProvider]
        : [lrclibProvider, neteaseProvider]

    for (const provider of orderedProviders) {
        const result = await provider.fetchBest(query)
        if (result && result.trim()) {
            return result
        }
    }

    return null
}
