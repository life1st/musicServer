import crypto from 'crypto'
import path from 'path'
import { Music } from "../types/Music"
import { Album } from "../types/Album"
import { MUSIC_DIR } from "./path"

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
    const { album, artist, year } = music
    const albumId = getAlbumId(music, musicDir)
    const albumName = album || ('未知专辑-' + (artist || getPathList(music.path, musicDir).shift() || 'root'))
    const info: Album = {
        albumId, name: albumName, artist, year,
        musicIds: [music.id]
    }

    return info
}