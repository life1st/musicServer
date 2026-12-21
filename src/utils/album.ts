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
    // TODO: use config.json decide use path gen id || use mediatag
}

export const genAlbumInfo = (music: Music, musicDir: string = MUSIC_DIR): Album => {
    const { album, artist, albumArtist, year } = music
    const albumId = getAlbumId(music, musicDir)
    const isCompilation = isCompilationArtistName(albumArtist || '') || (!albumArtist && isCompilationArtistName(artist || ''))
    const resolvedArtist = isCompilation
        ? COMPILATION_DISPLAY_NAME
        : (albumArtist || artist || '')
    const albumName = album || ('未知专辑-' + (resolvedArtist || getPathList(music.path, musicDir).shift() || 'root'))

    const artistIds = isCompilation
        ? []
        : (
            Array.isArray(music.albumArtistIds) && music.albumArtistIds.length > 0
                ? music.albumArtistIds
                : (Array.isArray(music.artistIds) ? music.artistIds : [])
        )

    const info: Album = {
        albumId,
        name: albumName,
        artist: resolvedArtist,
        ...(albumArtist ? { albumArtist } : {}),
        ...(artistIds.length > 0 ? { artistIds } : {}),
        ...(isCompilation ? { isCompilation: true } : {}),
        year,
        musicIds: [music.id],
    }

    return info
}

/**
 * Resolves the canonical album artist & compilation status across all tracks in an album.
 */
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

    // 1. Explicit compilation tag on majority of tracks
    if (explicitCompilationCount > 0 && explicitCompilationCount >= Math.ceil(tracks.length / 2)) {
        return {
            artist: COMPILATION_DISPLAY_NAME,
            albumArtist: COMPILATION_DISPLAY_NAME,
            artistIds: [],
            isCompilation: true,
        }
    }

    // 2. Explicit albumArtist tag present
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

    // 3. Heuristic compilation detection: >= 3 distinct primary artists and no single artist >= 50%
    if (primaryArtistCounts.size >= 3) {
        const sorted = Array.from(primaryArtistCounts.values()).sort((a, b) => b.count - a.count)
        const top = sorted[0]
        if (top.count / tracks.length < 0.5) {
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

    // 4. Pick most frequent primary artist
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
