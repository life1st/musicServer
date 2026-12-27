import { albumModel } from '../model/albumModel'
import { album as albumController } from '../controller/album'
import type { Album } from '../types/Album'
import { isCompilationArtistName } from './artistParser'
import {
    CJK_RE,
    COVER_MISS_COOLDOWN_MS,
    coverHttpClient,
    downloadValidatedImage,
    scoreTextMatch,
    type CoverCandidate,
    type CoverProviderName,
    type CoverQueueStatus,
    type ValidImageExt,
} from './coverProviderShared'

const NETEASE_ALBUM_PLACEHOLDERS = [
    '109951165434255510',
    'default_album',
]

export const isOnlineAlbumCoverDisabled = (): boolean => {
    return (
        process.env.MUSIC_SERVER_DISABLE_ONLINE_ALBUMS === '1' ||
        process.env.MUSIC_SERVER_DISABLE_ONLINE_COVERS === '1'
    )
}

const isUnknownAlbumName = (name?: string): boolean => {
    if (!name || !name.trim()) return true
    return name.trim().startsWith('未知专辑')
}

const isPlaceholderUrl = (url: string): boolean => {
    if (!url || !/^https?:\/\//i.test(url)) return true
    const lower = url.toLowerCase()
    return NETEASE_ALBUM_PLACEHOLDERS.some(p => lower.includes(p))
}

const buildSearchTerm = (albumName: string, artistName?: string): string => {
    const cleanAlbum = (albumName || '').trim()
    const cleanArtist = (artistName || '').trim()
    if (!cleanArtist || isCompilationArtistName(cleanArtist)) {
        return cleanAlbum
    }
    if (cleanAlbum.toLowerCase().includes(cleanArtist.toLowerCase())) {
        return cleanAlbum
    }
    return `${cleanAlbum} ${cleanArtist}`.trim()
}

export const scoreAlbumCandidate = (
    queryAlbum: string,
    queryArtist: string | undefined,
    candAlbum: string,
    candArtist: string,
): number => {
    const albumScore = scoreTextMatch(queryAlbum, candAlbum)
    if (albumScore === 0) return 0
    const cleanArtist = (queryArtist || '').trim()
    if (!cleanArtist || isCompilationArtistName(cleanArtist)) {
        return albumScore
    }
    const artistScore = scoreTextMatch(cleanArtist, candArtist)
    if (artistScore === 0) {
        return Math.round(albumScore * 0.55)
    }
    return Math.round(albumScore * 0.65 + artistScore * 0.35)
}

export const searchNeteaseAlbumCovers = async (
    albumName: string,
    artistName?: string,
    limit = 8,
): Promise<CoverCandidate[]> => {
    const term = buildSearchTerm(albumName, artistName)
    if (!term) return []
    try {
        const resp = await coverHttpClient.get('https://music.163.com/api/search/get/web', {
            params: { s: term, type: 10, limit },
            headers: { Referer: 'https://music.163.com/' },
        })
        const albums = resp.data?.result?.albums
        if (!Array.isArray(albums)) return []
        const results: CoverCandidate[] = []
        for (const item of albums) {
            const rawUrl = String(item?.picUrl || '')
            if (isPlaceholderUrl(rawUrl)) continue
            const imageUrl = rawUrl.replace(/^http:\/\//i, 'https://')
            const title = String(item?.name || '').trim()
            const subtitle = String(item?.artist?.name || '').trim()
            const score = scoreAlbumCandidate(albumName, artistName, title, subtitle)
            results.push({
                id: `netease:${item?.id || imageUrl}`,
                provider: 'netease',
                title: title || term,
                subtitle: subtitle || undefined,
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

export const searchItunesAlbumCovers = async (
    albumName: string,
    artistName?: string,
    limit = 8,
): Promise<CoverCandidate[]> => {
    const term = buildSearchTerm(albumName, artistName)
    if (!term) return []
    const country = CJK_RE.test(term) ? 'CN' : 'US'
    try {
        const resp = await coverHttpClient.get('https://itunes.apple.com/search', {
            params: { term, entity: 'album', limit, country },
        })
        const items = resp.data?.results
        if (!Array.isArray(items)) return []
        const results: CoverCandidate[] = []
        for (const item of items) {
            const rawUrl = String(item?.artworkUrl100 || item?.artworkUrl60 || '')
            if (isPlaceholderUrl(rawUrl)) continue
            const httpsUrl = rawUrl.replace(/^http:\/\//i, 'https://')
            const imageUrl = httpsUrl.replace(/\d+x\d+bb\.(jpg|png|webp)$/i, '1000x1000bb.$1')
            const previewUrl = httpsUrl.replace(/\d+x\d+bb\.(jpg|png|webp)$/i, '300x300bb.$1')
            const title = String(item?.collectionName || '').trim()
            const subtitle = String(item?.artistName || '').trim()
            const score = scoreAlbumCandidate(albumName, artistName, title, subtitle)
            results.push({
                id: `itunes:${item?.collectionId || imageUrl}`,
                provider: 'itunes',
                title: title || term,
                subtitle: subtitle || undefined,
                imageUrl,
                previewUrl,
                width: 1000,
                height: 1000,
                score,
            })
        }
        return results
    } catch {
        return []
    }
}

export const searchDeezerAlbumCovers = async (
    albumName: string,
    artistName?: string,
    limit = 8,
): Promise<CoverCandidate[]> => {
    const term = buildSearchTerm(albumName, artistName)
    if (!term) return []
    try {
        const resp = await coverHttpClient.get('https://api.deezer.com/search/album', {
            params: { q: term, limit },
        })
        const items = resp.data?.data
        if (!Array.isArray(items)) return []
        const results: CoverCandidate[] = []
        for (const item of items) {
            const imageUrl = String(item?.cover_xl || item?.cover_big || item?.cover_medium || '')
            if (isPlaceholderUrl(imageUrl)) continue
            const previewUrl = String(item?.cover_medium || item?.cover_big || imageUrl)
            const title = String(item?.title || '').trim()
            const subtitle = String(item?.artist?.name || '').trim()
            const score = scoreAlbumCandidate(albumName, artistName, title, subtitle)
            results.push({
                id: `deezer:${item?.id || imageUrl}`,
                provider: 'deezer',
                title: title || term,
                subtitle: subtitle || undefined,
                imageUrl,
                previewUrl,
                width: item?.cover_xl ? 1000 : 500,
                height: item?.cover_xl ? 1000 : 500,
                score,
            })
        }
        return results
    } catch {
        return []
    }
}

export const searchAlbumCoverCandidates = async (params: {
    albumName: string;
    artistName?: string;
    limitPerProvider?: number;
}): Promise<CoverCandidate[]> => {
    const albumName = (params.albumName || '').trim()
    const artistName = (params.artistName || '').trim() || undefined
    if (!albumName) return []
    const limit = params.limitPerProvider ?? 6

    const settled = await Promise.allSettled([
        searchNeteaseAlbumCovers(albumName, artistName, limit),
        searchItunesAlbumCovers(albumName, artistName, limit),
        searchDeezerAlbumCovers(albumName, artistName, limit),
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

    const preferNetease = CJK_RE.test(albumName) || CJK_RE.test(artistName || '')
    const providerOrder: Record<CoverProviderName, number> = preferNetease
        ? { netease: 0, itunes: 1, deezer: 2 }
        : { itunes: 0, deezer: 1, netease: 2 }

    merged.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score
        return providerOrder[a.provider] - providerOrder[b.provider]
    })
    return merged
}

export const fetchOnlineAlbumCover = async (
    albumName: string,
    artistName?: string,
    isCompilation?: boolean,
): Promise<{ buffer: Buffer; ext: ValidImageExt; provider: CoverProviderName } | null> => {
    if (isOnlineAlbumCoverDisabled() || isUnknownAlbumName(albumName)) {
        return null
    }
    const effectiveArtist = isCompilation ? undefined : artistName
    const preferNetease = CJK_RE.test(albumName) || CJK_RE.test(effectiveArtist || '')
    const providers: Array<{
        name: CoverProviderName;
        fn: (a: string, ar?: string) => Promise<CoverCandidate[]>;
    }> = preferNetease
        ? [
            { name: 'netease', fn: searchNeteaseAlbumCovers },
            { name: 'itunes', fn: searchItunesAlbumCovers },
            { name: 'deezer', fn: searchDeezerAlbumCovers },
        ]
        : [
            { name: 'itunes', fn: searchItunesAlbumCovers },
            { name: 'deezer', fn: searchDeezerAlbumCovers },
            { name: 'netease', fn: searchNeteaseAlbumCovers },
        ]

    for (const provider of providers) {
        const candidates = await provider.fn(albumName, effectiveArtist)
        const best = candidates
            .filter(c => c.score >= 70)
            .sort((a, b) => b.score - a.score)[0]
        if (!best) continue
        const downloaded = await downloadValidatedImage(best.imageUrl, { enforceAllowlist: true })
        if (downloaded) {
            return { ...downloaded, provider: provider.name }
        }
    }
    return null
}

class AlbumCoverFetcher {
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

    shouldFetch(album: Album, force = false): boolean {
        if (isOnlineAlbumCoverDisabled()) return false
        if (isUnknownAlbumName(album.name)) return false
        if (album.coverSource === 'manual' && !force) return false
        if (!force && album.coverUrl) return false
        if (!force && album.coverMissAt && Date.now() - album.coverMissAt < COVER_MISS_COOLDOWN_MS) {
            return false
        }
        return true
    }

    enqueueMissing(albums: Album[]): number {
        if (isOnlineAlbumCoverDisabled() || process.env.NODE_ENV === 'test') return 0
        let added = 0
        for (const album of albums) {
            if (!album?.albumId || !this.shouldFetch(album, false)) continue
            if (this.queuedSet.has(album.albumId)) continue
            this.queuedSet.add(album.albumId)
            this.queue.push(album.albumId)
            this.stats.totalEnqueued++
            added++
        }
        this.pump()
        return added
    }

    async refreshOne(albumId: string, force = true): Promise<boolean> {
        if (isOnlineAlbumCoverDisabled()) return false
        const found = await albumModel.getAlbum(albumId)
        if (!found) return false
        if (!this.shouldFetch(found, force)) return false

        const result = await fetchOnlineAlbumCover(
            found.name,
            found.albumArtist || found.artist,
            found.isCompilation,
        )
        if (!result) {
            await albumController.markCoverMiss(found.albumId)
            return false
        }

        const updated = await albumController.applyCoverFromBuffer({
            albumId: found.albumId,
            buffer: result.buffer,
            ext: result.ext,
            source: 'online',
            overwriteDir: false,
        })
        return Boolean(updated)
    }

    private pump() {
        while (this.running < this.concurrency && this.queue.length > 0) {
            const albumId = this.queue.shift()!
            this.running++
            void this.refreshOne(albumId, false)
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
                    this.queuedSet.delete(albumId)
                    this.running--
                    this.pump()
                })
        }
    }
}

export const albumCoverFetcher = new AlbumCoverFetcher()
