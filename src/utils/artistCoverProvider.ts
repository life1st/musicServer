import { artistUtil, Artist } from './artists'
import { normalizeArtistKey } from './artistParser'
import {
    CJK_RE,
    COVER_MISS_COOLDOWN_MS,
    coverHttpClient,
    detectImageExtension,
    downloadValidatedImage,
    type CoverCandidate,
    type CoverQueueStatus,
    type ValidImageExt,
} from './coverProviderShared'

export { COVER_MISS_COOLDOWN_MS, detectImageExtension, downloadValidatedImage }

const NETEASE_PLACEHOLDER_PATTERNS = [
    '5639395138885805',
    '109951165434255510',
    'default_avatar',
]

export const isOnlineArtistCoverDisabled = (): boolean => {
    return (
        process.env.MUSIC_SERVER_DISABLE_ONLINE_ARTISTS === '1' ||
        process.env.MUSIC_SERVER_DISABLE_ONLINE_COVERS === '1'
    )
}

const isPlaceholderUrl = (url: string): boolean => {
    if (!url || !/^https?:\/\//i.test(url)) return true
    const lower = url.toLowerCase()
    return NETEASE_PLACEHOLDER_PATTERNS.some(p => lower.includes(p))
}

const scoreArtistNameMatch = (query: string, candidate: string): number => {
    const q = normalizeArtistKey(query)
    const c = normalizeArtistKey(candidate)
    if (!q || !c) return 0
    if (q === c) return 100
    if (c.includes(q) || q.includes(c)) return 70
    return 0
}

export const searchNeteaseArtistCandidates = async (
    artistName: string,
    limit = 6,
): Promise<CoverCandidate[]> => {
    if (!artistName.trim()) return []
    try {
        const resp = await coverHttpClient.get('https://music.163.com/api/search/get/web', {
            params: { s: artistName, type: 100, limit },
            headers: { Referer: 'https://music.163.com/' },
        })
        const artists = resp.data?.result?.artists
        if (!Array.isArray(artists) || artists.length === 0) return []

        const results: CoverCandidate[] = []
        for (const item of artists) {
            const name = String(item?.name || '').trim()
            const aliasList: string[] = Array.isArray(item?.alias) ? item.alias : []
            const score = Math.max(
                scoreArtistNameMatch(artistName, name),
                ...aliasList.map(al => scoreArtistNameMatch(artistName, String(al || ''))),
            )
            const rawUrl = String(item?.picUrl || item?.img1v1Url || '')
            if (isPlaceholderUrl(rawUrl)) continue
            const imageUrl = rawUrl.replace(/^http:\/\//i, 'https://')
            results.push({
                id: `netease:${item?.id || imageUrl}`,
                provider: 'netease',
                title: name || artistName,
                subtitle: aliasList.length > 0 ? aliasList.slice(0, 2).join(' / ') : undefined,
                imageUrl,
                previewUrl: `${imageUrl}?param=300y300`,
                score,
            })
        }
        return results
    } catch {
        return []
    }
}

export const searchDeezerArtistCandidates = async (
    artistName: string,
    limit = 6,
): Promise<CoverCandidate[]> => {
    if (!artistName.trim()) return []
    try {
        const resp = await coverHttpClient.get('https://api.deezer.com/search/artist', {
            params: { q: artistName, limit },
        })
        const artists = resp.data?.data
        if (!Array.isArray(artists) || artists.length === 0) return []

        const results: CoverCandidate[] = []
        for (const item of artists) {
            const name = String(item?.name || '').trim()
            const score = scoreArtistNameMatch(artistName, name)
            const imageUrl = String(item?.picture_xl || item?.picture_big || item?.picture_medium || '')
            if (isPlaceholderUrl(imageUrl)) continue
            const previewUrl = String(item?.picture_medium || item?.picture_big || imageUrl)
            results.push({
                id: `deezer:${item?.id || imageUrl}`,
                provider: 'deezer',
                title: name || artistName,
                imageUrl,
                previewUrl,
                width: item?.picture_xl ? 1000 : 500,
                height: item?.picture_xl ? 1000 : 500,
                score,
            })
        }
        return results
    } catch {
        return []
    }
}

export const searchNeteaseArtistCoverUrl = async (artistName: string): Promise<string | null> => {
    const list = await searchNeteaseArtistCandidates(artistName, 5)
    const best = list.filter(c => c.score >= 70).sort((a, b) => b.score - a.score)[0]
    return best ? best.imageUrl : null
}

export const searchDeezerArtistCoverUrl = async (artistName: string): Promise<string | null> => {
    const list = await searchDeezerArtistCandidates(artistName, 5)
    const best = list.filter(c => c.score >= 70).sort((a, b) => b.score - a.score)[0]
    return best ? best.imageUrl : null
}

export const searchArtistCoverCandidates = async (params: {
    artistName: string;
    limitPerProvider?: number;
}): Promise<CoverCandidate[]> => {
    const artistName = (params.artistName || '').trim()
    if (!artistName) return []
    const limit = params.limitPerProvider ?? 6

    const settled = await Promise.allSettled([
        searchNeteaseArtistCandidates(artistName, limit),
        searchDeezerArtistCandidates(artistName, limit),
    ])

    const seen = new Set<string>()
    const merged: CoverCandidate[] = []
    for (const res of settled) {
        if (res.status !== 'fulfilled') continue
        for (const cand of res.value) {
            if (!cand.imageUrl || seen.has(cand.imageUrl)) continue
            seen.add(cand.imageUrl)
            merged.push(cand)
        }
    }

    const preferNetease = CJK_RE.test(artistName)
    merged.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        if (a.provider === b.provider) return 0
        if (preferNetease) return a.provider === 'netease' ? -1 : 1
        return a.provider === 'deezer' ? -1 : 1
    })
    return merged
}

export const fetchOnlineArtistCover = async (
    artistName: string,
): Promise<{ buffer: Buffer; ext: ValidImageExt; provider: 'netease' | 'deezer' } | null> => {
    if (isOnlineArtistCoverDisabled() || !artistName.trim()) {
        return null
    }

    const preferNetease = CJK_RE.test(artistName)
    const providers: Array<{ name: 'netease' | 'deezer'; fn: (q: string) => Promise<string | null> }> = preferNetease
        ? [
            { name: 'netease', fn: searchNeteaseArtistCoverUrl },
            { name: 'deezer', fn: searchDeezerArtistCoverUrl },
        ]
        : [
            { name: 'deezer', fn: searchDeezerArtistCoverUrl },
            { name: 'netease', fn: searchNeteaseArtistCoverUrl },
        ]

    for (const provider of providers) {
        const url = await provider.fn(artistName)
        if (!url) continue
        const downloaded = await downloadValidatedImage(url)
        if (downloaded) {
            return { ...downloaded, provider: provider.name }
        }
    }
    return null
}

class ArtistCoverFetcher {
    private queue: string[] = []
    private queuedSet = new Set<string>()
    private running = 0
    private readonly concurrency = 2
    private stats = {
        totalEnqueued: 0,
        completed: 0,
        succeeded: 0,
        failed: 0,
    }

    getStatus(): CoverQueueStatus {
        return {
            queued: this.queue.length,
            running: this.running,
            totalEnqueued: this.stats.totalEnqueued,
            completed: this.stats.completed,
            succeeded: this.stats.succeeded,
            failed: this.stats.failed,
        }
    }

    shouldFetch(artist: Artist, force = false): boolean {
        if (isOnlineArtistCoverDisabled()) return false
        if (artist.coverSource === 'manual' || artist.coverSource === 'local') return false
        if (!force && artist.coverSource === 'online' && artist.cover) return false
        if (!force && artist.coverMissAt && Date.now() - artist.coverMissAt < COVER_MISS_COOLDOWN_MS) {
            return false
        }
        return true
    }

    enqueueMissing(artists: Artist[]): number {
        if (isOnlineArtistCoverDisabled() || process.env.NODE_ENV === 'test') return 0
        let added = 0
        for (const artist of artists) {
            if (!this.shouldFetch(artist, false)) continue
            if (this.queuedSet.has(artist.artistId)) continue
            this.queuedSet.add(artist.artistId)
            this.queue.push(artist.artistId)
            this.stats.totalEnqueued++
            added++
        }
        this.pump()
        return added
    }

    async refreshOne(artistIdOrName: string, force = true): Promise<boolean> {
        if (isOnlineArtistCoverDisabled()) return false
        const artist = await artistUtil.getArtistByIdOrName(artistIdOrName)
        if (!artist) return false
        if (!this.shouldFetch(artist, force)) return false

        const result = await fetchOnlineArtistCover(artist.name)
        if (!result) {
            await artistUtil.markCoverMiss(artist.artistId)
            return false
        }

        return artistUtil.setArtistCoverFromBuffer({
            artistIdOrName: artist.artistId,
            buffer: result.buffer,
            ext: result.ext,
            source: 'online',
        })
    }

    private pump() {
        while (this.running < this.concurrency && this.queue.length > 0) {
            const artistId = this.queue.shift()!
            this.running++
            void this.refreshOne(artistId, false)
                .then(ok => {
                    this.stats.completed++
                    if (ok) this.stats.succeeded++
                    else this.stats.failed++
                })
                .catch(() => {
                    this.stats.completed++
                    this.stats.failed++
                })
                .finally(() => {
                    this.queuedSet.delete(artistId)
                    this.running--
                    this.pump()
                })
        }
    }
}

export const artistCoverFetcher = new ArtistCoverFetcher()
