import axios from 'axios'
import { artistUtil, Artist } from './artists'
import { normalizeArtistKey } from './artistParser'

const REQUEST_TIMEOUT_MS = 6000
const MIN_IMAGE_BYTES = 1024
const MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const COVER_MISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000
const CJK_RE = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/

// Known NetEase Cloud Music default placeholder avatar IDs
const NETEASE_PLACEHOLDER_PATTERNS = [
    '5639395138885805',
    '109951165434255510',
    'default_avatar',
]

const httpClient = axios.create({
    timeout: REQUEST_TIMEOUT_MS,
    headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; musicServer/1.0)',
    },
})

export const isOnlineArtistCoverDisabled = (): boolean => {
    return process.env.MUSIC_SERVER_DISABLE_ONLINE_ARTISTS === '1'
}

export const detectImageExtension = (buf: Buffer): '.jpg' | '.png' | '.webp' | null => {
    if (!buf || buf.length < 12) return null
    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return '.jpg'
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return '.png'
    if (
        buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
        buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
    ) {
        return '.webp'
    }
    return null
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

export const searchNeteaseArtistCoverUrl = async (artistName: string): Promise<string | null> => {
    try {
        const resp = await httpClient.get('https://music.163.com/api/search/get/web', {
            params: {
                s: artistName,
                type: 100,
                limit: 5,
            },
            headers: {
                Referer: 'https://music.163.com/',
            },
        })
        const artists = resp.data?.result?.artists
        if (!Array.isArray(artists) || artists.length === 0) return null

        let bestUrl: string | null = null
        let bestScore = 0
        for (const item of artists) {
            const name = String(item?.name || '')
            const aliasList: string[] = Array.isArray(item?.alias) ? item.alias : []
            const score = Math.max(
                scoreArtistNameMatch(artistName, name),
                ...aliasList.map(al => scoreArtistNameMatch(artistName, String(al || ''))),
            )
            const url = String(item?.picUrl || item?.img1v1Url || '')
            if (score >= 70 && score > bestScore && !isPlaceholderUrl(url)) {
                bestScore = score
                bestUrl = url.replace(/^http:\/\//i, 'https://')
            }
        }
        return bestUrl
    } catch {
        return null
    }
}

export const searchDeezerArtistCoverUrl = async (artistName: string): Promise<string | null> => {
    try {
        const resp = await httpClient.get('https://api.deezer.com/search/artist', {
            params: {
                q: artistName,
                limit: 5,
            },
        })
        const artists = resp.data?.data
        if (!Array.isArray(artists) || artists.length === 0) return null

        let bestUrl: string | null = null
        let bestScore = 0
        for (const item of artists) {
            const name = String(item?.name || '')
            const score = scoreArtistNameMatch(artistName, name)
            const url = String(item?.picture_xl || item?.picture_big || item?.picture_medium || '')
            if (score >= 70 && score > bestScore && !isPlaceholderUrl(url)) {
                bestScore = score
                bestUrl = url
            }
        }
        return bestUrl
    } catch {
        return null
    }
}

export const downloadValidatedImage = async (
    url: string,
): Promise<{ buffer: Buffer; ext: '.jpg' | '.png' | '.webp' } | null> => {
    try {
        const resp = await httpClient.get(url, {
            responseType: 'arraybuffer',
            maxContentLength: MAX_IMAGE_BYTES,
            maxBodyLength: MAX_IMAGE_BYTES,
        })
        const buf = Buffer.from(resp.data)
        if (buf.length < MIN_IMAGE_BYTES || buf.length > MAX_IMAGE_BYTES) {
            return null
        }
        const ext = detectImageExtension(buf)
        if (!ext) return null
        return { buffer: buf, ext }
    } catch {
        return null
    }
}

export const fetchOnlineArtistCover = async (
    artistName: string,
): Promise<{ buffer: Buffer; ext: '.jpg' | '.png' | '.webp'; provider: 'netease' | 'deezer' } | null> => {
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
                .catch(() => false)
                .finally(() => {
                    this.queuedSet.delete(artistId)
                    this.running--
                    this.pump()
                })
        }
    }
}

export const artistCoverFetcher = new ArtistCoverFetcher()
