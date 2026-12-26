import { albumModel } from '../../model/albumModel'
import { libraryModel } from '../../model/libraryModel'
import type { Album } from '../../types/Album'
import type { Music } from '../../types/Music'
import {
    computeArtistId,
    isCompilationArtistName,
    parseArtistMetadata,
    splitArtistNames,
} from '../artistParser'
import { excludeProps } from '../obj'
import type { Artist, ArtistDetail } from './types'

export interface ArtistDetailIndexEntry {
    songIds: string[];
    ownedAlbumIds: string[];
}

export const buildArtistDetailIndex = async (
    aliasMap: Map<string, string>,
): Promise<Map<string, ArtistDetailIndexEntry>> => {
    const [allMusic, allAlbums] = await Promise.all([
        libraryModel.getMusicList(0, 100_000),
        albumModel.getAlbumListBy({}, { pageNum: 0, limit: 100_000 }),
    ])

    const map = new Map<string, { songIds: Set<string>; ownedAlbumIds: Set<string> }>()
    const ensure = (artistId: string) => {
        let entry = map.get(artistId)
        if (!entry) {
            entry = { songIds: new Set(), ownedAlbumIds: new Set() }
            map.set(artistId, entry)
        }
        return entry
    }

    for (const alb of allAlbums) {
        if (!alb.albumId || alb.isCompilation || isCompilationArtistName(alb.artist || '')) continue
        const names = splitArtistNames(alb.albumArtist || alb.artist, { aliases: aliasMap })
        for (const name of names) {
            ensure(computeArtistId(name)).ownedAlbumIds.add(alb.albumId)
        }
    }

    for (const music of allMusic) {
        if (!music.id) continue
        const names = Array.isArray(music.artists) && music.artists.length > 0
            ? splitArtistNames(music.artists, { aliases: aliasMap })
            : parseArtistMetadata(
                { artist: music.artist, albumArtist: music.albumArtist },
                { aliases: aliasMap },
            ).artistNames
        for (const name of names) {
            ensure(computeArtistId(name)).songIds.add(music.id)
        }
    }

    const result = new Map<string, ArtistDetailIndexEntry>()
    for (const [artistId, sets] of map.entries()) {
        result.set(artistId, {
            songIds: Array.from(sets.songIds),
            ownedAlbumIds: Array.from(sets.ownedAlbumIds),
        })
    }
    return result
}

export const fetchArtistDetailFromIndex = async (
    artist: Artist,
    entry: ArtistDetailIndexEntry | undefined,
): Promise<ArtistDetail> => {
    const songIds = entry?.songIds ?? []
    const ownedAlbumIds = entry?.ownedAlbumIds ?? []
    const ownedAlbumSet = new Set(ownedAlbumIds)

    const [rawSongs, rawAlbums] = await Promise.all([
        songIds.length > 0 ? libraryModel.getMusicListBy({ ids: songIds }) : Promise.resolve([]),
        ownedAlbumIds.length > 0
            ? albumModel.getAlbumListBy(
                { albumId: { $in: ownedAlbumIds } },
                { pageNum: 0, limit: ownedAlbumIds.length },
            )
            : Promise.resolve([]),
    ])

    const albums: Album[] = rawAlbums.map(alb => excludeProps(alb, ['_id']))
    albums.sort(
        (a, b) => Number(b.year || 0) - Number(a.year || 0) || (a.name || '').localeCompare(b.name || ''),
    )

    const songs: Music[] = []
    const appearedSongs: Music[] = []
    for (const music of rawSongs) {
        const lightSong = excludeProps(music, ['path', '_id', 'keyword', 'extraInfo'])
        songs.push(lightSong)
        if (!music.albumId || !ownedAlbumSet.has(music.albumId)) {
            appearedSongs.push(lightSong)
        }
    }

    songs.sort((a, b) => {
        const albumCmp = (a.album || '').localeCompare(b.album || '')
        if (albumCmp !== 0) return albumCmp
        const trackDiff = (Number(a.trackNumber) || 9999) - (Number(b.trackNumber) || 9999)
        if (trackDiff !== 0) return trackDiff
        return (a.title || '').localeCompare(b.title || '')
    })

    appearedSongs.sort((a, b) => {
        const albumCmp = (a.album || '').localeCompare(b.album || '')
        if (albumCmp !== 0) return albumCmp
        const trackDiff = (Number(a.trackNumber) || 9999) - (Number(b.trackNumber) || 9999)
        if (trackDiff !== 0) return trackDiff
        return (a.title || '').localeCompare(b.title || '')
    })

    return { artist, albums, songs, appearedSongs }
}
