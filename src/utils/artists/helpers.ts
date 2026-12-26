import fs from 'fs/promises'
import pinyin from 'pinyinlite'
import { computeArtistId, normalizeArtistKey } from '../artistParser'
import type { Artist, ArtistCoverSource } from './types'

export const ALBUM_FALLBACK_COVER_RE = /^album_([a-f0-9]{16,64})\.(?:jpg|jpeg|png|webp)$/i

export const fileExists = async (filePath: string): Promise<boolean> => {
    try {
        const stat = await fs.stat(filePath)
        return stat.isFile()
    } catch {
        return false
    }
}

export const readDirFileSet = async (dirPath: string): Promise<Set<string>> => {
    try {
        const entries = await fs.readdir(dirPath)
        return new Set(entries)
    } catch {
        return new Set()
    }
}

export const computePinyin = (name: string): string => {
    if (!name) return ''
    try {
        return pinyin(name).reduce((acc: string, cur: string[]) => {
            if (!Array.isArray(cur) || cur.length === 0) return acc
            const sorted = [...cur].sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0))
            return acc + (sorted[0] || '')
        }, '')
    } catch {
        return name.toLowerCase()
    }
}

export const safeDecode = (value: string): string => {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

export const makeAlbumFallbackCoverName = (albumId: string): string => `album_${albumId}.jpg`

const resolveLoadedCoverSource = (
    rawCoverSource: unknown,
    cover?: string,
): ArtistCoverSource => {
    if (typeof rawCoverSource === 'string' && rawCoverSource) {
        return rawCoverSource as ArtistCoverSource
    }
    if (!cover) return 'none'
    return ALBUM_FALLBACK_COVER_RE.test(cover) ? 'album_fallback' : 'manual'
}

export const normalizeLoadedArtist = (item: unknown): Artist | null => {
    if (!item || typeof item !== 'object') return null
    const raw = item as Record<string, unknown>
    if (typeof raw.name !== 'string' || !raw.name.trim()) return null

    const name = raw.name.trim()
    const normalizedName = typeof raw.normalizedName === 'string' && raw.normalizedName.trim()
        ? raw.normalizedName.trim()
        : normalizeArtistKey(name)
    const artistId = typeof raw.artistId === 'string' && raw.artistId.trim()
        ? raw.artistId.trim()
        : computeArtistId(name)
    const cover = typeof raw.cover === 'string' && raw.cover && raw.cover !== 'undefined' && raw.cover !== 'null'
        ? raw.cover
        : undefined
    const coverSource = resolveLoadedCoverSource(raw.coverSource, cover)
    const aliases: string[] | undefined = Array.isArray(raw.aliases)
        ? Array.from(new Set<string>(
            raw.aliases
                .filter((a: unknown): a is string => typeof a === 'string' && Boolean(a.trim()))
                .map((a: string) => a.trim()),
        ))
        : undefined

    return {
        artistId,
        name,
        normalizedName,
        pinyin: typeof raw.pinyin === 'string' && raw.pinyin ? raw.pinyin : computePinyin(name),
        ...(cover ? { cover } : {}),
        coverSource,
        ...(typeof raw.fallbackAlbumId === 'string' && raw.fallbackAlbumId ? { fallbackAlbumId: raw.fallbackAlbumId } : {}),
        ...(typeof raw.songCount === 'number' ? { songCount: raw.songCount } : {}),
        ...(typeof raw.albumCount === 'number' ? { albumCount: raw.albumCount } : {}),
        ...(typeof raw.isAlbumArtist === 'boolean' ? { isAlbumArtist: raw.isAlbumArtist } : {}),
        ...(typeof raw.isCompilation === 'boolean' ? { isCompilation: raw.isCompilation } : {}),
        ...(aliases && aliases.length > 0 ? { aliases } : {}),
        ...(typeof raw.coverFetchedAt === 'number' ? { coverFetchedAt: raw.coverFetchedAt } : {}),
        ...(typeof raw.coverMissAt === 'number' ? { coverMissAt: raw.coverMissAt } : {}),
    }
}
