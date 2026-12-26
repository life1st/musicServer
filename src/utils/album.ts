import crypto from 'crypto'
import path from 'path'
import { Music } from '../types/Music'
import { Album } from '../types/Album'
import { MUSIC_DIR } from './path'
import {
    COMPILATION_DISPLAY_NAME,
    computeArtistId,
    isCompilationArtistName,
    parseArtistMetadata,
} from './artistParser'
import { getMusicTimestamp } from './pinyin'

const getPathList = (p: string, musicDir: string = MUSIC_DIR): string[] => {
    const resolvedDir = path.dirname(path.resolve(p))
    const resolvedRoot = path.resolve(musicDir)
    const rel = path.relative(resolvedRoot, resolvedDir)
    if (rel === '') {
        return []
    }
    if (!rel.startsWith('..') && !path.isAbsolute(rel)) {
        return rel.split(path.sep).filter(Boolean)
    }

    const dirs = path.dirname(p).split(path.sep)
    const startAt = dirs.indexOf('music')

    return startAt >= 0 ? dirs.slice(startAt + 1).filter(Boolean) : dirs.filter(Boolean)
}

export const getAlbumId = (music: Music, musicDir: string = MUSIC_DIR) => {
    const { path: musicPath } = music
    const dirs = getPathList(musicPath, musicDir)
    const rawKey = dirs.reduce((acc, dir) => acc + dir, '') || 'root'
    return crypto.createHash('md5').update(rawKey).digest('hex')
}

const COMPILATION_MIN_DISTINCT_PRIMARY_ARTISTS = 3
const COMPILATION_DOMINANT_ARTIST_RATIO = 0.5

const resolveAlbumArtistIds = (music: Music, isCompilation: boolean): string[] => {
    if (isCompilation) return []
    if (Array.isArray(music.albumArtistIds) && music.albumArtistIds.length > 0) {
        return music.albumArtistIds
    }
    if (Array.isArray(music.artistIds)) {
        return music.artistIds
    }
    return []
}

export const genAlbumInfo = (music: Music, musicDir: string = MUSIC_DIR): Album => {
    const { album, artist, albumArtist, year } = music
    const albumId = getAlbumId(music, musicDir)
    const isCompilation = isCompilationArtistName(albumArtist || '') || (!albumArtist && isCompilationArtistName(artist || ''))
    const resolvedArtist = isCompilation
        ? COMPILATION_DISPLAY_NAME
        : (albumArtist || artist || '')
    const albumName = album || ('未知专辑-' + (resolvedArtist || getPathList(music.path, musicDir).shift() || 'root'))

    const artistIds = resolveAlbumArtistIds(music, isCompilation)
    const trackTimestamp = getMusicTimestamp(music)

    const info: Album = {
        albumId,
        name: albumName,
        artist: resolvedArtist,
        ...(albumArtist ? { albumArtist } : {}),
        ...(artistIds.length > 0 ? { artistIds } : {}),
        ...(isCompilation ? { isCompilation: true } : {}),
        ...(trackTimestamp > 0 ? { addedAt: trackTimestamp } : {}),
        year,
        musicIds: [music.id],
    }

    return info
}

export const resolveAlbumArtistSummary = (
    tracks: Music[],
): {
    artist: string;
    albumArtist?: string;
    artistIds: string[];
    isCompilation: boolean;
} => {
    if (!tracks || tracks.length === 0) {
        return { artist: '', artistIds: [], isCompilation: false }
    }

    const albumArtistCounts = new Map<string, { display: string; count: number; ids: string[] }>()
    const primaryArtistCounts = new Map<string, { display: string; count: number; id: string }>()
    let explicitCompilationCount = 0

    for (const track of tracks) {
        const parsed = (Array.isArray(track.artists) && Array.isArray(track.artistIds))
            ? {
                artistNames: track.artists,
                artistIds: track.artistIds,
                albumArtistName: track.albumArtist || '',
                albumArtistIds: track.albumArtistIds || [],
                isCompilation: isCompilationArtistName(track.albumArtist || '') ||
                    (track.artists.length === 0 && isCompilationArtistName(track.artist || '')),
            }
            : parseArtistMetadata({
                artist: track.artist,
                albumArtist: track.albumArtist,
            })

        if (parsed.isCompilation) {
            explicitCompilationCount++
        }

        if (parsed.albumArtistName && !isCompilationArtistName(parsed.albumArtistName)) {
            const key = parsed.albumArtistName.toLowerCase()
            const cur = albumArtistCounts.get(key)
            if (cur) {
                cur.count++
            } else {
                albumArtistCounts.set(key, {
                    display: parsed.albumArtistName,
                    count: 1,
                    ids: parsed.albumArtistIds.length > 0
                        ? parsed.albumArtistIds
                        : [computeArtistId(parsed.albumArtistName)],
                })
            }
        }

        if (parsed.artistNames.length > 0) {
            const primary = parsed.artistNames[0]
            const primaryId = parsed.artistIds[0] || computeArtistId(primary)
            const cur = primaryArtistCounts.get(primaryId)
            if (cur) {
                cur.count++
            } else {
                primaryArtistCounts.set(primaryId, { display: primary, count: 1, id: primaryId })
            }
        }
    }

    if (explicitCompilationCount > 0 && explicitCompilationCount >= Math.ceil(tracks.length / 2)) {
        return {
            artist: COMPILATION_DISPLAY_NAME,
            albumArtist: COMPILATION_DISPLAY_NAME,
            artistIds: [],
            isCompilation: true,
        }
    }

    if (albumArtistCounts.size > 0) {
        const sorted = Array.from(albumArtistCounts.values()).sort((a, b) => b.count - a.count)
        const top = sorted[0]
        return {
            artist: top.display,
            albumArtist: top.display,
            artistIds: top.ids,
            isCompilation: false,
        }
    }

    if (primaryArtistCounts.size >= COMPILATION_MIN_DISTINCT_PRIMARY_ARTISTS) {
        const sorted = Array.from(primaryArtistCounts.values()).sort((a, b) => b.count - a.count)
        const top = sorted[0]
        if (top.count / tracks.length < COMPILATION_DOMINANT_ARTIST_RATIO) {
            return {
                artist: COMPILATION_DISPLAY_NAME,
                albumArtist: COMPILATION_DISPLAY_NAME,
                artistIds: [],
                isCompilation: true,
            }
        }
        return {
            artist: top.display,
            artistIds: [top.id],
            isCompilation: false,
        }
    }

    if (primaryArtistCounts.size > 0) {
        const sorted = Array.from(primaryArtistCounts.values()).sort((a, b) => b.count - a.count)
        const top = sorted[0]
        return {
            artist: top.display,
            artistIds: [top.id],
            isCompilation: false,
        }
    }

    const fallbackArtist = tracks.find(t => t.artist)?.artist || ''
    return {
        artist: fallbackArtist,
        artistIds: [],
        isCompilation: isCompilationArtistName(fallbackArtist),
    }
}
