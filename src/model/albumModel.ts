import { DB_DIR } from '../utils/path'
import { computePinyin, sortAlbumDocs } from '../utils/pinyin'
import { libraryModel } from './libraryModel'
import type { Album, AlbumSort } from '../types/Album'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { NeDbRepo } from './baseRepo'

export type AlbumDoc = Album & { _id?: string }

const enrichAlbumSortFields = (doc: AlbumDoc, existing?: AlbumDoc, now = Date.now()): AlbumDoc => {
    const hasDocAddedAt = typeof doc.addedAt === 'number' && Number.isFinite(doc.addedAt) && doc.addedAt > 0
    const addedAt = hasDocAddedAt ? doc.addedAt : (existing?.addedAt ?? now)
    return {
        ...doc,
        addedAt,
        namePinyin: computePinyin(doc.name || ''),
        artistPinyin: computePinyin(doc.albumArtist || doc.artist || ''),
    }
}

const resolveInitialMusicIds = (musicId?: string, incomingMusicIds?: string[]): string[] => {
    if (musicId) {
        return [musicId]
    }
    if (Array.isArray(incomingMusicIds)) {
        return Array.from(new Set(incomingMusicIds))
    }
    return []
}

export class AlbumModel {
    private db: NeDbRepo<AlbumDoc>
    private albumLocks = new Map<string, Promise<unknown>>()
    private sortedCache = new Map<AlbumSort, AlbumDoc[]>()

    constructor(dbDir: string = DB_DIR) {
        this.db = new NeDbRepo<AlbumDoc>(dbDir, 'albumModel', ['albumId'])
    }

    private invalidateSortCache(): void {
        this.sortedCache.clear()
    }

    stopAutocompaction() {
        this.db.stopAutocompaction()
    }

    async compactDatafile(): Promise<void> {
        await this.db.compactDatafile()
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
        const album = await this.db.findOne({ albumId: id })
        if (album && needSongs) {
            const songs = await libraryModel.getMusicListBy({ ids: album.musicIds })
            return { ...album, songs }
        }
        return album
    }

    async getAllAlbums(): Promise<AlbumDoc[]> {
        return this.db.getAllData()
    }

    async getAlbumListBy(
        condition: Record<string, any> = {},
        config: {
            pageNum?: number;
            limit?: number;
            sort?: AlbumSort;
        } = {}
    ): Promise<AlbumDoc[]> {
        const { pageNum = 0, limit = DEFAULT_LIMIT, sort = 'default' } = config
        const safeLimit = Math.max(1, limit)
        const skip = Math.max(0, pageNum) * safeLimit
        const hasCondition = Object.keys(condition).length > 0

        if (sort === 'default') {
            return this.db.find(condition, { skip, limit: safeLimit })
        }

        if (hasCondition) {
            const matched = await this.db.find(condition)
            return sortAlbumDocs(matched, sort).slice(skip, skip + safeLimit)
        }

        let sorted = this.sortedCache.get(sort)
        if (!sorted) {
            const allRows = await this.db.getAllData()
            sorted = sortAlbumDocs(allRows, sort)
            this.sortedCache.set(sort, sorted)
        }
        return sorted.slice(skip, skip + safeLimit)
    }

    async bulkInsert(albums: Album[]): Promise<void> {
        if (!Array.isArray(albums) || albums.length === 0) return
        const now = Date.now()
        const docs = albums.map((item, idx) => enrichAlbumSortFields(item, undefined, now + idx))
        await this.db.insert(docs)
        this.invalidateSortCache()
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
            const existAlbum = await this.db.findOne({ albumId })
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
                const enriched = enrichAlbumSortFields(merged, existAlbum)
                const updated = (await this.db.update({ albumId }, enriched)) > 0
                if (updated) this.invalidateSortCache()
                return updated
            }

            const newDoc = enrichAlbumSortFields({
                albumId,
                name: incoming.name || '',
                artist: incoming.artist || '',
                ...(incoming.albumArtist ? { albumArtist: incoming.albumArtist } : {}),
                ...(incoming.year ? { year: incoming.year } : {}),
                ...(incoming.coverId ? { coverId: incoming.coverId } : {}),
                ...(incoming.coverUrl ? { coverUrl: incoming.coverUrl } : {}),
                ...(typeof incoming.addedAt === 'number' ? { addedAt: incoming.addedAt } : {}),
                musicIds: resolveInitialMusicIds(musicId, incoming.musicIds),
            })
            const inserted = (await this.db.insert(newDoc)) !== null
            if (inserted) this.invalidateSortCache()
            return inserted
        })
    }

    async bulkUpdateAlbums(entries: Array<{ albumInfo: Album; musicIds: string[] }>): Promise<number> {
        if (!Array.isArray(entries) || entries.length === 0) {
            return 0
        }
        await this.db.ensureLoaded()
        let changedCount = 0
        const now = Date.now()
        let insertSeq = 0

        for (const entry of entries) {
            const albumId = entry?.albumInfo?.albumId
            if (!albumId) continue
            const updated = await this.withAlbumLock(albumId, async () => {
                const existAlbum = await this.db.findOne({ albumId })
                if (existAlbum) {
                    const { merged, changed } = this.mergeAlbumDoc(
                        existAlbum,
                        entry.albumInfo,
                        entry.musicIds,
                        false,
                    )
                    if (!changed) return false
                    const enriched = enrichAlbumSortFields(merged, existAlbum, now)
                    return (await this.db.update({ albumId }, enriched)) > 0
                }
                const newDoc = enrichAlbumSortFields({
                    albumId,
                    name: entry.albumInfo.name || '',
                    artist: entry.albumInfo.artist || '',
                    ...(entry.albumInfo.albumArtist ? { albumArtist: entry.albumInfo.albumArtist } : {}),
                    ...(entry.albumInfo.year ? { year: entry.albumInfo.year } : {}),
                    ...(entry.albumInfo.coverId ? { coverId: entry.albumInfo.coverId } : {}),
                    ...(entry.albumInfo.coverUrl ? { coverUrl: entry.albumInfo.coverUrl } : {}),
                    ...(typeof entry.albumInfo.addedAt === 'number' ? { addedAt: entry.albumInfo.addedAt } : {}),
                    musicIds: Array.from(new Set(entry.musicIds.filter(Boolean))),
                }, undefined, now + insertSeq++)
                return (await this.db.insert(newDoc)) !== null
            })
            if (updated) {
                changedCount++
            }
        }
        if (changedCount > 0) this.invalidateSortCache()
        return changedCount
    }

    async removeMusicFromAlbum(albumId: string, musicId: string): Promise<boolean> {
        return this.withAlbumLock(albumId, async () => {
            const album = await this.db.findOne({ albumId })
            if (!album) {
                return false
            }
            const musicIds = Array.isArray(album.musicIds) ? album.musicIds : []
            const newMusicIds = musicIds.filter(id => id !== musicId)
            if (newMusicIds.length === musicIds.length) {
                return false
            }
            const updated = (await this.db.update({ albumId }, { ...album, musicIds: newMusicIds })) > 0
            if (updated) this.invalidateSortCache()
            return updated
        })
    }

    async bulkRemoveMusicFromAlbums(removals: Map<string, Set<string>>): Promise<number> {
        if (!removals || removals.size === 0) return 0
        let updated = 0
        for (const [albumId, idsToRemove] of removals.entries()) {
            if (!albumId || idsToRemove.size === 0) continue
            const changed = await this.withAlbumLock(albumId, async () => {
                const album = await this.db.findOne({ albumId })
                if (!album) return false
                const musicIds = Array.isArray(album.musicIds) ? album.musicIds : []
                const newMusicIds = musicIds.filter(id => !idsToRemove.has(id))
                if (newMusicIds.length === musicIds.length) return false
                return (await this.db.update({ albumId }, { ...album, musicIds: newMusicIds })) > 0
            })
            if (changed) updated++
        }
        if (updated > 0) this.invalidateSortCache()
        return updated
    }

    async replaceMusicId(oldId: string, newId: string, albumId?: string): Promise<number> {
        if (!oldId || !newId || oldId === newId) {
            return 0
        }
        const query = albumId ? { albumId, musicIds: oldId } : { musicIds: oldId }
        const matched = await this.db.find(query)
        let updated = 0
        for (const doc of matched) {
            await this.withAlbumLock(doc.albumId, async () => {
                const latest = await this.db.findOne({ albumId: doc.albumId })
                if (!latest || !Array.isArray(latest.musicIds) || !latest.musicIds.includes(oldId)) {
                    return
                }
                const nextIds = Array.from(new Set(latest.musicIds.map(id => (id === oldId ? newId : id))))
                updated += await this.db.update({ albumId: doc.albumId }, { ...latest, musicIds: nextIds })
            })
        }
        if (updated > 0) this.invalidateSortCache()
        return updated
    }

    async deleteEmptyAlbums(): Promise<number> {
        const allAlbums = await this.db.find({})
        const emptyIds = allAlbums
            .filter(item => !Array.isArray(item.musicIds) || item.musicIds.length === 0)
            .map(item => item._id)
            .filter((id): id is string => Boolean(id))

        if (emptyIds.length === 0) {
            return 0
        }
        const removed = await this.db.remove({ _id: { $in: emptyIds } }, { multi: true })
        if (removed > 0) this.invalidateSortCache()
        return removed
    }

    async deleteAlbum(id?: string, config?: {
        _id?: string;
    }): Promise<boolean> {
        if (id) {
            const removed = (await this.db.remove({ albumId: id })) > 0
            if (removed) this.invalidateSortCache()
            return removed
        }
        const { _id } = config || {}
        if (_id) {
            const removed = (await this.db.remove({ _id })) > 0
            if (removed) this.invalidateSortCache()
            return removed
        }
        return false
    }
}

const albumModel = new AlbumModel()

export { albumModel }
