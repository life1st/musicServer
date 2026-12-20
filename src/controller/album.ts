import { createReadStream } from 'fs'
import fs from 'fs/promises'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { albumModel, AlbumModel } from '../model/albumModel'
import { libraryModel } from '../model/libraryModel'
import { Music } from '../types/Music'
import { Album as IAlbum } from '../types/Album'
import { genAlbumInfo } from '../utils/album'
import { genCoverInfo } from '../utils/cover'
import { escapeRegExp, sanitizeSearchQuery } from '../utils/security'

const MAX_COVER_CACHE = 300

export class Album {
    private model: AlbumModel
    private album2Cover = new Map<string, string>()
    private isRebuilding = false

    constructor(model: AlbumModel = albumModel) {
        this.model = model
    }

    private setCachedCover(albumId: string, coverUrl?: string) {
        if (!coverUrl) {
            this.album2Cover.delete(albumId)
            return
        }
        if (this.album2Cover.has(albumId)) {
            this.album2Cover.delete(albumId)
        }
        this.album2Cover.set(albumId, coverUrl)
        while (this.album2Cover.size > MAX_COVER_CACHE) {
            const oldestKey = this.album2Cover.keys().next().value
            if (oldestKey === undefined) break
            this.album2Cover.delete(oldestKey)
        }
    }

    async getCover(albumId: string) {
        let coverUrl = this.album2Cover.get(albumId)
        if (!coverUrl) {
            const found = await this.model.getAlbum(albumId)
            if (found?.coverUrl) {
                coverUrl = found.coverUrl
                this.setCachedCover(albumId, coverUrl)
            }
        } else {
            this.setCachedCover(albumId, coverUrl)
        }
        if (coverUrl) {
            try {
                const stat = await fs.stat(coverUrl)
                if (stat.isFile()) {
                    return createReadStream(coverUrl)
                }
            } catch {
                this.album2Cover.delete(albumId)
            }
        }
        return null
    }

    async getAlbum(albumId: string, config: { needSongs?: boolean } = {}) {
        return this.model.getAlbum(albumId, config)
    }

    async getAlbumList({ pageNum = 0, artist, name, needSongs, limit = DEFAULT_LIMIT }: {
        pageNum?: number;
        name?: string;
        artist?: string;
        needSongs?: boolean;
        limit?: number;
    }) {
        const condition: Record<string, any> = {}
        const safeArtist = sanitizeSearchQuery(artist)
        const safeName = sanitizeSearchQuery(name)
        if (safeArtist) {
            condition.artist = { $regex: new RegExp(escapeRegExp(safeArtist), 'i') }
        }
        if (safeName) {
            condition.name = { $regex: new RegExp(escapeRegExp(safeName), 'i') }
        }
        const albums = await this.model.getAlbumListBy(condition, { pageNum, limit })
        if (needSongs) {
            return await Promise.all(albums.map(async item => ({
                ...item,
                songs: await libraryModel.getMusicListBy({ ids: item.musicIds })
            })))
        }
        return albums
    }

    async searchAlbums(keyword: string, pageNum = 0, limit = DEFAULT_LIMIT) {
        const safeKeyword = sanitizeSearchQuery(keyword)
        if (!safeKeyword) {
            return []
        }
        const regex = new RegExp(escapeRegExp(safeKeyword), 'i')
        return this.model.getAlbumListBy(
            {
                $or: [
                    { name: { $regex: regex } },
                    { artist: { $regex: regex } },
                ],
            },
            { pageNum, limit },
        )
    }

    async updateAlbumBy({ music, album }: {
        music?: Music;
        album?: IAlbum;
    }) {
        let hasUpdate = false
        let albumInfo: IAlbum | null = null
        let musicId: string | undefined

        if (music) {
            albumInfo = genAlbumInfo(music)
            if (music.coverId && music.coverUrl) {
                albumInfo.coverId = music.coverId
                albumInfo.coverUrl = music.coverUrl
            } else if (!albumInfo.coverId) {
                const { coverId, coverUrl } = await genCoverInfo({ music })
                if (coverId) albumInfo.coverId = coverId
                if (coverUrl) albumInfo.coverUrl = coverUrl
            }
            musicId = music.id
        } else if (album) {
            albumInfo = album
        }

        if (albumInfo) {
            hasUpdate = await this.model.updateAlbum({ albumInfo, musicId })
            if (hasUpdate) {
                this.album2Cover.delete(albumInfo.albumId)
            }
        }

        return hasUpdate ? albumInfo : null
    }

    async deleteAlbum(albumId: string) {
        const deleted = await this.model.deleteAlbum(albumId)
        if (deleted) {
            this.album2Cover.delete(albumId)
        }
        return deleted
    }

    async createAlbumFromLibrary() {
        if (this.isRebuilding) {
            return { skipped: true, reason: 'already running' }
        }
        this.isRebuilding = true
        const LIMIT = 100
        let page = 0
        const start = Date.now()
        console.log('start create album from library', start)
        let count = 0
        try {
            while (true) {
                const musicList = await libraryModel.getMusicList(page++, LIMIT)
                console.log(`create album from library page ${page}`)
                count += musicList.length
                for (const music of musicList) {
                    let musicExist = false
                    try {
                        musicExist = Boolean(await fs.stat(music.path))
                    } catch {
                        console.log(`${music.path} not exist anymore.`)
                    }
                    if (musicExist) {
                        const albumInfo = await this.updateAlbumBy({ music })
                        if (albumInfo) {
                            if (music.albumId !== albumInfo.albumId) {
                                await libraryModel.updateMusic({
                                    ...music,
                                    albumId: albumInfo.albumId,
                                })
                            }
                        } else if (music.albumId) {
                            const { albumId: _removed, ...restMusic } = music
                            await libraryModel.updateMusic(restMusic)
                        }
                    } else {
                        await Promise.all([
                            music.albumId ? this.model.removeMusicFromAlbum(music.albumId, music.id) : Promise.resolve(false),
                            libraryModel.deleteMusic(music.id, { saveToDel: false })
                        ])
                    }
                }
                if (musicList.length < LIMIT) {
                    break
                }
            }
            console.log('createAlbumFromLibrary finish', (Date.now() - start) / 1000 + ' sec.', count, 'songs')
            const deleteAlbumsCount = await this.model.deleteEmptyAlbums()
            console.log('delete empty album finish, count:', deleteAlbumsCount, (Date.now() - start) / 1000 + ' sec.')
            return { skipped: false, count, deleteAlbumsCount }
        } finally {
            this.isRebuilding = false
        }
    }
}

const album = new Album()
export { album }
