import axios from 'axios'

export const COVER_REQUEST_TIMEOUT_MS = 6000
export const MIN_IMAGE_BYTES = 1024
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const COVER_MISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000
export const CJK_RE = /[\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/

export type CoverProviderName = 'netease' | 'itunes' | 'deezer'
export type ValidImageExt = '.jpg' | '.png' | '.webp'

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

export const coverHttpClient = axios.create({
    timeout: COVER_REQUEST_TIMEOUT_MS,
    headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; musicServer/1.0)',
    },
})

const ALLOWED_COVER_HOST_SUFFIXES = [
    '.music.126.net',
    '.126.net',
    '.mzstatic.com',
    '.dzcdn.net',
]

const ALLOWED_COVER_EXACT_HOSTS = new Set([
    'music.163.com',
    'api.deezer.com',
    'cdn-images.dzcdn.net',
    'cdns-images.dzcdn.net',
    'e-cdns-images.dzcdn.net',
])

export const isAllowedCoverImageUrl = (rawUrl: string): boolean => {
    if (!rawUrl || typeof rawUrl !== 'string') return false
    let parsed: URL
    try {
        parsed = new URL(rawUrl.trim())
    } catch {
        return false
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return false
    }
    const host = parsed.hostname.toLowerCase()
    if (!host) return false
    if (ALLOWED_COVER_EXACT_HOSTS.has(host)) return true
    return ALLOWED_COVER_HOST_SUFFIXES.some(suffix => host.endsWith(suffix))
}

export const detectImageExtension = (buf: Buffer): ValidImageExt | null => {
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

export const normalizeCoverText = (input: string): string => {
    return String(input || '')
        .toLowerCase()
        .replace(/[\s\-_.,:;'"!?()[\]{}【】（）《》「」『』·・/\\]+/g, '')
        .trim()
}

export const scoreTextMatch = (query: string, candidate: string): number => {
    const q = normalizeCoverText(query)
    const c = normalizeCoverText(candidate)
    if (!q || !c) return 0
    if (q === c) return 100
    if (c.includes(q) || q.includes(c)) {
        const ratio = Math.min(q.length, c.length) / Math.max(q.length, c.length)
        return Math.round(65 + ratio * 25)
    }
    return 0
}

export const downloadValidatedImage = async (
    url: string,
    options?: { enforceAllowlist?: boolean },
): Promise<{ buffer: Buffer; ext: ValidImageExt } | null> => {
    if (!url || !/^https?:\/\//i.test(url)) return null
    if (options?.enforceAllowlist && !isAllowedCoverImageUrl(url)) {
        return null
    }
    try {
        const resp = await coverHttpClient.get(url, {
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
