import crypto from 'crypto'
import path from 'path'
import { Music } from "../types/Music"
import { Album } from "../types/Album"

const getPathList = (p: string) => {
    const dirs = path.dirname(p).split(path.sep)
    const startAt = dirs.indexOf('music')

    return dirs.slice(startAt + 1)
}

export const getAlbumId = (music: Music) => {
    const { path: musicPath } = music
    const dirs = getPathList(musicPath)
    const rawKey = dirs.reduce((acc, dir) => acc + dir, '') || 'root'
    return crypto.createHash('md5').update(rawKey).digest('hex')
    // TODO: use config.json decide use path gen id || use mediatag
}

export const genAlbumInfo = (music: Music): Album => {
    const { album, artist, year } = music
    const albumId = getAlbumId(music)
    const albumName = album || ('未知专辑-' + (artist || getPathList(music.path).shift() || 'root'))
    const info: Album = {
        albumId, name: albumName, artist, year,
        musicIds: [music.id]
    }

    return info
}