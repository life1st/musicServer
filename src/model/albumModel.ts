import path from 'path'
import Datastore from '@seald-io/nedb'
import { DB_DIR } from '../utils/path'
import { getDir } from '../utils/file'
import { libraryModel } from './libraryModel'
import { Album } from '../types/Album'
import { DEFAULT_LIMIT } from '../shareCommon/consts'

const AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000

export type AlbumDoc = Album & { _id?: string }

export class AlbumModel {
    private dbFile: string
    private db: Datastore<AlbumDoc>
    private albumLocks = new Map<string, Promise<unknown>>()

    constructor(dbDir: string = DB_DIR) {
        getDir(dbDir)
        this.dbFile = path.resolve(dbDir, 'albumModel')
        this.db = new Datastore<AlbumDoc>({ filename: this.dbFile, autoload: true })
        void this.db.ensureIndexAsync({ fieldName: 'albumId' })
        if (process.env.NODE_ENV !== 'test') {
            this.db.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
        }
    }

    stopAutocompaction() {
        this.db.stopAutocompaction()
    }

    private async ensureLoaded(): Promise<void> {
        if (this.db.autoloadPromise) {
            await this.db.autoloadPromise
        }
    }

    async compactDatafile(): Promise<void> {
        await this.ensureLoaded()
        await this.db.compactDatafileAsync()
    }

    private mergeAlbumDoc(
        existAlbum: AlbumDoc,
        incoming: Partial<Album>,
        musicIds: string[] | undefined,
        isExplicitEdit: boolean,
    ): { merged: AlbumDoc; changed: boolean } {
        const merged: AlbumDoc = { ...existAlbum }
        let changed = false

        for (const key of Object.keys(incoming) as Array<keyof Album>) {
            if (key === 'musicIds' || key === 'songs') continue
            const val = incoming[key]
            if (key === 'coverId' || key === 'coverUrl') {
                if (typeof val === 'string' && val.trim()) {
                    if ((isExplicitEdit || !existAlbum[key]) && existAlbum[key] !== val) {
                        merged[key] = val
                        changed = true
                    }
                }
                continue
            }
            if (key === 'name') {
                if (typeof val === 'string' && val.trim()) {
                    const existName = existAlbum.name || ''
                    const incomingIsUnknown = val.includes('未知专辑')
                    const existIsUnknown = !existName || existName.includes('未知专辑')
                    if ((isExplicitEdit || !incomingIsUnknown || existIsUnknown) && existAlbum.name !== val) {
                        merged.name = val
                        changed = true
                    }
                }
                continue
            }
            if (val !== undefined && val !== null && val !== '' && (existAlbum as any)[key] !== val) {
                ;(merged as any)[key] = val
                changed = true
            }
        }

        const existingIds = Array.isArray(existAlbum.musicIds) ? existAlbum.musicIds : []
        const toAdd = musicIds ?? (Array.isArray(incoming.musicIds) ? incoming.musicIds : undefined)
        if (toAdd && toAdd.length > 0) {
            const nextSet = new Set(existingIds)
            for (const id of toAdd) {
                if (id) nextSet.add(id)
            }
            if (nextSet.size !== existingIds.length) {
                merged.musicIds = Array.from(nextSet)
                changed = true
            } else {
                merged.musicIds = existingIds
            }
        } else {
            merged.musicIds = existingIds
        }

        return { merged, changed }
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
        const album = (await this.db.findOneAsync<AlbumDoc>({ albumId: id })) || null
        if (album && needSongs) {
            const songs = await libraryModel.getMusicListBy({ ids: album.musicIds })
            return { ...album, songs }
        }
        return album
    }

    async getAlbumListBy(
        condition: Record<string, any> = {},
        config: {
            pageNum?: number;
            limit?: number;
        } = {}
    ): Promise<AlbumDoc[]> {
        const { pageNum = 0, limit = DEFAULT_LIMIT } = config
        const rows = await this.db
            .findAsync<AlbumDoc>(condition)
            .skip(Math.max(0, pageNum) * Math.max(1, limit))
            .limit(limit)
            .execAsync()
        return rows as unknown as AlbumDoc[]
    }

    async bulkInsert(albums: Album[]): Promise<void> {
        if (!Array.isArray(albums) || albums.length === 0) return
        await this.db.insertAsync(albums)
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
            const existAlbum = await this.db.findOneAsync<AlbumDoc>({ albumId })
            const incoming = albumInfo as Partial<Album>
            const isExplicitEdit = !musicId

            if (existAlbum) {
                const { merged, changed } = this.mergeAlbumDoc(
                    existAlbum,
                    incoming,
                    musicId ? [musicId] : undefined,
                    isExplicitEdit,
                )
                if (!changed) {
                    return true
                }
                const { numAffected } = await this.db.updateAsync({ albumId }, merged, {})
                return numAffected > 0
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
            return (await this.db.insertAsync(newDoc)) !== null
        })
    }

    async bulkUpdateAlbums(entries: Array<{ albumInfo: Album; musicIds: string[] }>): Promise<number> {
        if (!Array.isArray(entries) || entries.length === 0) {
            return 0
        }
        await this.ensureLoaded()
        let changedCount = 0

        for (const entry of entries) {
            const albumId = entry?.albumInfo?.albumId
            if (!albumId) continue
            const updated = await this.withAlbumLock(albumId, async () => {
                const existAlbum = await this.db.findOneAsync<AlbumDoc>({ albumId })
                if (existAlbum) {
                    const { merged, changed } = this.mergeAlbumDoc(
                        existAlbum,
                        entry.albumInfo,
                        entry.musicIds,
                        false,
                    )
                    if (!changed) return false
                    const { numAffected } = await this.db.updateAsync({ albumId }, merged, {})
                    return numAffected > 0
                }
                const newDoc: Album = {
                    albumId,
                    name: entry.albumInfo.name || '',
                    artist: entry.albumInfo.artist || '',
                    ...(entry.albumInfo.year ? { year: entry.albumInfo.year } : {}),
                    ...(entry.albumInfo.coverId ? { coverId: entry.albumInfo.coverId } : {}),
                    ...(entry.albumInfo.coverUrl ? { coverUrl: entry.albumInfo.coverUrl } : {}),
                    musicIds: Array.from(new Set(entry.musicIds.filter(Boolean))),
                }
                return (await this.db.insertAsync(newDoc)) !== null
            })
            if (updated) {
                changedCount++
            }
        }
        return changedCount
    }

    async removeMusicFromAlbum(albumId: string, musicId: string): Promise<boolean> {
        return this.withAlbumLock(albumId, async () => {
            const album = await this.db.findOneAsync<AlbumDoc>({ albumId })
            if (!album) {
                return false
            }
            const musicIds = Array.isArray(album.musicIds) ? album.musicIds : []
            const newMusicIds = musicIds.filter(id => id !== musicId)
            if (newMusicIds.length === musicIds.length) {
                return false
            }
            const { numAffected } = await this.db.updateAsync({ albumId }, { ...album, musicIds: newMusicIds }, {})
            return numAffected > 0
        })
    }

    async bulkRemoveMusicFromAlbums(removals: Map<string, Set<string>>): Promise<number> {
        if (!removals || removals.size === 0) return 0
        let updated = 0
        for (const [albumId, idsToRemove] of removals.entries()) {
            if (!albumId || idsToRemove.size === 0) continue
            const changed = await this.withAlbumLock(albumId, async () => {
                const album = await this.db.findOneAsync<AlbumDoc>({ albumId })
                if (!album) return false
                const musicIds = Array.isArray(album.musicIds) ? album.musicIds : []
                const newMusicIds = musicIds.filter(id => !idsToRemove.has(id))
                if (newMusicIds.length === musicIds.length) return false
                const { numAffected } = await this.db.updateAsync({ albumId }, { ...album, musicIds: newMusicIds }, {})
                return numAffected > 0
            })
            if (changed) updated++
        }
        return updated
    }

    async replaceMusicId(oldId: string, newId: string, albumId?: string): Promise<number> {
        if (!oldId || !newId || oldId === newId) {
            return 0
        }
        const query = albumId ? { albumId, musicIds: oldId } : { musicIds: oldId }
        const matched = (await this.db.findAsync<AlbumDoc>(query).execAsync()) as unknown as AlbumDoc[]
        let updated = 0
        for (const doc of matched) {
            await this.withAlbumLock(doc.albumId, async () => {
                const latest = await this.db.findOneAsync<AlbumDoc>({ albumId: doc.albumId })
                if (!latest || !Array.isArray(latest.musicIds) || !latest.musicIds.includes(oldId)) {
                    return
                }
                const nextIds = Array.from(new Set(latest.musicIds.map(id => (id === oldId ? newId : id))))
                const { numAffected } = await this.db.updateAsync({ albumId: doc.albumId }, { ...latest, musicIds: nextIds }, {})
                updated += numAffected
            })
        }
        return updated
    }

    async deleteEmptyAlbums(): Promise<number> {
        const allAlbums = (await this.db.findAsync<AlbumDoc>({}).execAsync()) as unknown as AlbumDoc[]
        const emptyIds = allAlbums
            .filter(item => !Array.isArray(item.musicIds) || item.musicIds.length === 0)
            .map(item => item._id)
            .filter((id): id is string => Boolean(id))

        if (emptyIds.length === 0) {
            return 0
        }
        return await this.db.removeAsync({ _id: { $in: emptyIds } }, { multi: true })
    }

    async deleteAlbum(id?: string, config?: {
        _id?: string;
    }): Promise<boolean> {
        if (id) {
            return (await this.db.removeAsync({ albumId: id }, {})) > 0
        }
        const { _id } = config || {}
        if (_id) {
            return (await this.db.removeAsync({ _id }, {})) > 0
        }
        return false
    }
}

const albumModel = new AlbumModel()

export { albumModel }
