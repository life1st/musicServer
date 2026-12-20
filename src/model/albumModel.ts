import path from 'path'
import Nedb from 'nedb-promises'
import { DB_DIR } from '../utils/path'
import { getDir } from '../utils/file'
import { libraryModel } from './libraryModel'
import { Album } from '../types/Album'
import { DEFAULT_LIMIT } from '../shareCommon/consts'

const AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000

export type AlbumDoc = Album & { _id?: string }

export class AlbumModel {
    private dbFile: string
    private db: Nedb<AlbumDoc>
    private albumLocks = new Map<string, Promise<unknown>>()

    constructor(dbDir: string = DB_DIR) {
        getDir(dbDir)
        this.dbFile = path.resolve(dbDir, 'albumModel')
        this.db = Nedb.create(this.dbFile)
        void this.db.ensureIndex({ fieldName: 'albumId' })
        if (process.env.NODE_ENV !== 'test') {
            this.db.persistence.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
        }
    }

    stopAutocompaction() {
        this.db.persistence.stopAutocompaction()
    }

    private withAlbumLock<T>(albumId: string, fn: () => Promise<T>): Promise<T> {
        const prev = this.albumLocks.get(albumId) || Promise.resolve()
        const next = prev.then(fn, fn)
        const tracked = next.finally(() => {
            if (this.albumLocks.get(albumId) === tracked) {
                this.albumLocks.delete(albumId)
            }
        })
        this.albumLocks.set(albumId, tracked)
        return next
    }

    async getAlbum(id: string, config?: {
        needSongs?: boolean;
    }): Promise<AlbumDoc | null> {
        const { needSongs = false } = config || {}
        const album = await this.db.findOne<AlbumDoc>({ albumId: id })
        if (album && needSongs) {
            const songs = await libraryModel.getMusicListBy({ ids: album.musicIds })
            return { ...album, songs }
        }
        return album
    }

    async getAlbumListBy(
        condition: Record<string, any>,
        config: {
            pageNum?: number;
            limit?: number;
        } = {}
    ): Promise<AlbumDoc[]> {
        const { pageNum = 0, limit = DEFAULT_LIMIT } = config
        return await this.db.find<AlbumDoc>(condition).skip(pageNum * limit).limit(limit).exec()
    }

    async updateAlbum({ albumInfo, musicId }: {
        albumInfo: Album | { albumId: string; [key: string]: any };
        musicId?: string;
    }): Promise<boolean> {
        const { albumId } = albumInfo || {}
        if (!albumId) {
            return false
        }

        return this.withAlbumLock(albumId, async () => {
            const existAlbum = await this.db.findOne<AlbumDoc>({ albumId })
            const incoming = albumInfo as Partial<Album>
            const isExplicitEdit = !musicId

            if (existAlbum) {
                const merged: AlbumDoc = { ...existAlbum }

                for (const key of Object.keys(incoming) as Array<keyof Album>) {
                    if (key === 'musicIds' || key === 'songs') continue
                    const val = incoming[key]
                    if (key === 'coverId' || key === 'coverUrl') {
                        if (typeof val === 'string' && val.trim()) {
                            if (isExplicitEdit || !existAlbum[key]) {
                                merged[key] = val
                            }
                        }
                        continue
                    }
                    if (key === 'name') {
                        if (typeof val === 'string' && val.trim()) {
                            const existName = existAlbum.name || ''
                            const incomingIsUnknown = val.includes('未知专辑')
                            const existIsUnknown = !existName || existName.includes('未知专辑')
                            if (isExplicitEdit || !incomingIsUnknown || existIsUnknown) {
                                merged.name = val
                            }
                        }
                        continue
                    }
                    if (val !== undefined && val !== null && val !== '') {
                        ;(merged as any)[key] = val
                    }
                }

                const existingIds = Array.isArray(existAlbum.musicIds) ? existAlbum.musicIds : []
                if (musicId) {
                    merged.musicIds = Array.from(new Set(existingIds.concat(musicId)))
                } else if (Array.isArray(incoming.musicIds)) {
                    merged.musicIds = Array.from(new Set(existingIds.concat(incoming.musicIds)))
                } else {
                    merged.musicIds = existingIds
                }

                return await this.db.update({ albumId }, merged, {}) > 0
            }

            const newDoc: Album = {
                albumId,
                name: incoming.name || '',
                artist: incoming.artist || '',
                ...(incoming.year ? { year: incoming.year } : {}),
                ...(incoming.coverId ? { coverId: incoming.coverId } : {}),
                ...(incoming.coverUrl ? { coverUrl: incoming.coverUrl } : {}),
                musicIds: musicId
                    ? [musicId]
                    : (Array.isArray(incoming.musicIds) ? Array.from(new Set(incoming.musicIds)) : []),
            }
            return (await this.db.insert(newDoc)) !== null
        })
    }

    async removeMusicFromAlbum(albumId: string, musicId: string): Promise<boolean> {
        return this.withAlbumLock(albumId, async () => {
            const album = await this.db.findOne<AlbumDoc>({ albumId })
            if (!album) {
                return false
            }
            const musicIds = Array.isArray(album.musicIds) ? album.musicIds : []
            const newMusicIds = musicIds.filter(id => id !== musicId)
            return await this.db.update({ albumId }, { ...album, musicIds: newMusicIds }, {}) > 0
        })
    }

    async replaceMusicId(oldId: string, newId: string, albumId?: string): Promise<number> {
        if (!oldId || !newId || oldId === newId) {
            return 0
        }
        const query = albumId ? { albumId, musicIds: oldId } : { musicIds: oldId }
        const matched = await this.db.find<AlbumDoc>(query).exec()
        let updated = 0
        for (const doc of matched) {
            await this.withAlbumLock(doc.albumId, async () => {
                const latest = await this.db.findOne<AlbumDoc>({ albumId: doc.albumId })
                if (!latest || !Array.isArray(latest.musicIds) || !latest.musicIds.includes(oldId)) {
                    return
                }
                const nextIds = Array.from(new Set(latest.musicIds.map(id => (id === oldId ? newId : id))))
                const count = await this.db.update({ albumId: doc.albumId }, { ...latest, musicIds: nextIds }, {})
                updated += count
            })
        }
        return updated
    }

    async deleteEmptyAlbums(): Promise<number> {
        const allAlbums = await this.db.find<AlbumDoc>({}).exec()
        const emptyIds = allAlbums
            .filter(item => !Array.isArray(item.musicIds) || item.musicIds.length === 0)
            .map(item => item._id)
            .filter((id): id is string => Boolean(id))

        if (emptyIds.length === 0) {
            return 0
        }
        return await this.db.remove({ _id: { $in: emptyIds } }, { multi: true })
    }

    async deleteAlbum(id?: string, config?: {
        _id?: string;
    }): Promise<boolean> {
        if (id) {
            return await this.db.remove({ albumId: id }, {}) > 0
        }
        const { _id } = config || {}
        if (_id) {
            return await this.db.remove({ _id }, {}) > 0
        }
        return false
    }
}

const albumModel = new AlbumModel()

export { albumModel }
