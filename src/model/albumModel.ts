import { DB_DIR } from '../utils/path'
import { computePinyin, resolveAlbumTrackTimestamp, sortAlbumDocs } from '../utils/pinyin'
import { libraryModel, type LibraryModel } from './libraryModel'
import type { Album, AlbumSort } from '../types/Album'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { NeDbRepo } from './baseRepo'

export type AlbumDoc = Album & { _id?: string }

const resolveAlbumAddedAt = (
    docAddedAt: unknown,
    existingAddedAt: unknown,
    isNew: boolean,
    now: number,
): number | undefined => {
    if (typeof docAddedAt === 'number' && Number.isFinite(docAddedAt) && docAddedAt >= 0) {
        return docAddedAt
    }
    if (typeof existingAddedAt === 'number' && Number.isFinite(existingAddedAt) && existingAddedAt >= 0) {
        return existingAddedAt
    }
    return isNew ? now : undefined
}

const enrichAlbumSortFields = (doc: AlbumDoc, existing?: AlbumDoc, now = Date.now()): AlbumDoc => {
    const addedAt = resolveAlbumAddedAt(doc.addedAt, existing?.addedAt, !existing, now)
    const enriched: AlbumDoc = {
        ...doc,
        namePinyin: computePinyin(doc.name || ''),
        artistPinyin: computePinyin(doc.albumArtist || doc.artist || ''),
    }
    if (addedAt !== undefined) {
        enriched.addedAt = addedAt
    }
    return enriched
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
    private library: LibraryModel
    private albumLocks = new Map<string, Promise<unknown>>()
    private sortedCache = new Map<AlbumSort, AlbumDoc[]>()
    private pendingBackfillIds = new Set<string>()
    private backfillChain: Promise<void> = Promise.resolve()

    constructor(dbDir: string = DB_DIR, library: LibraryModel = libraryModel) {
        this.db = new NeDbRepo<AlbumDoc>(dbDir, 'albumModel', ['albumId'])
        this.library = library
    }

    invalidateSortCache(): void {
        this.sortedCache.clear()
    }

    flushPendingBackfills(): Promise<void> {
        return this.backfillChain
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
            if ((key as string) === '_id' || key === 'musicIds' || key === 'songs') continue
            const val = incoming[key]
            if (key === 'coverId' || key === 'coverUrl' || key === 'coverSource' || key === 'coverFetchedAt') {
                if (val !== undefined && val !== null && val !== '') {
                    const isProtected = !isExplicitEdit && existAlbum.coverSource === 'manual'
                    if (!isProtected && (isExplicitEdit || !existAlbum[key]) && existAlbum[key] !== val) {
                        ;(merged as any)[key] = val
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
            if (key === 'addedAt') {
                if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
                    const existTs = typeof existAlbum.addedAt === 'number' && Number.isFinite(existAlbum.addedAt)
                        ? existAlbum.addedAt
                        : -1
                    if (isExplicitEdit) {
                        if (existTs !== val) {
                            merged.addedAt = val
                            changed = true
                        }
                    } else if (val > existTs) {
                        merged.addedAt = val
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

    private scheduleTimestampBackfill(updates: Array<{ albumId: string; addedAt: number }>): void {
        if (updates.length === 0) return
        const run = async () => {
            for (const { albumId, addedAt } of updates) {
                try {
                    await this.withAlbumLock(albumId, async () => {
                        const latest = await this.db.findOne({ albumId })
                        if (!latest || latest.addedAt === addedAt) return
                        await this.db.update({ albumId }, { ...latest, addedAt })
                    })
                } catch (err) {
                    console.warn('[albumModel] async addedAt backfill failed:', albumId, err)
                } finally {
                    this.pendingBackfillIds.delete(albumId)
                }
            }
        }
        this.backfillChain = this.backfillChain.then(run, run)
    }

    private async reconcileLatestTimestamps(docs: AlbumDoc[]): Promise<AlbumDoc[]> {
        if (docs.length === 0) return docs
        const tsIndex = await this.library.getAllTrackTimestamps()
        if (tsIndex.byTrackId.size === 0 && tsIndex.byAlbumId.size === 0) {
            return docs
        }
        const backfillUpdates: Array<{ albumId: string; addedAt: number }> = []
        const reconciled = docs.map(doc => {
            const { found, timestamp } = resolveAlbumTrackTimestamp(doc, tsIndex)
            if (!found) return doc
            const currentTs = typeof doc.addedAt === 'number' && Number.isFinite(doc.addedAt)
                ? doc.addedAt
                : undefined
            if (currentTs === timestamp) {
                return doc
            }
            if (!this.pendingBackfillIds.has(doc.albumId)) {
                this.pendingBackfillIds.add(doc.albumId)
                backfillUpdates.push({ albumId: doc.albumId, addedAt: timestamp })
            }
            return { ...doc, addedAt: timestamp }
        })
        if (backfillUpdates.length > 0) {
            this.scheduleTimestampBackfill(backfillUpdates)
        }
        return reconciled
    }

    async getAlbum(id: string, config?: {
        needSongs?: boolean;
    }): Promise<AlbumDoc | null> {
        const { needSongs = false } = config || {}
        const album = await this.db.findOne({ albumId: id })
        if (album && needSongs) {
            const songs = await this.library.getMusicListBy({ ids: album.musicIds })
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
            const prepared = sort === 'latest'
                ? await this.reconcileLatestTimestamps(matched)
                : matched
            return sortAlbumDocs(prepared, sort).slice(skip, skip + safeLimit)
        }

        let sorted = this.sortedCache.get(sort)
        if (!sorted) {
            const allRows = await this.db.getAllData()
            const prepared = sort === 'latest'
                ? await this.reconcileLatestTimestamps(allRows)
                : allRows
            sorted = sortAlbumDocs(prepared, sort)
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
                const query = existAlbum._id ? { _id: existAlbum._id } : { albumId }
                const updated = (await this.db.update(query, enriched)) > 0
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
                    const query = existAlbum._id ? { _id: existAlbum._id } : { albumId }
                    return (await this.db.update(query, enriched)) > 0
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

    async updateAlbumCoverMeta(
        albumId: string,
        patch: {
            coverId?: string;
            coverUrl?: string;
            coverSource?: Album['coverSource'];
            coverFetchedAt?: number;
            coverMissAt?: number | null;
        },
    ): Promise<AlbumDoc | null> {
        if (!albumId) return null
        return this.withAlbumLock(albumId, async () => {
            const existAlbum = await this.db.findOne({ albumId })
            if (!existAlbum) return null
            const nextDoc: AlbumDoc = { ...existAlbum }
            if (patch.coverId !== undefined) nextDoc.coverId = patch.coverId
            if (patch.coverUrl !== undefined) nextDoc.coverUrl = patch.coverUrl
            if (patch.coverSource !== undefined) nextDoc.coverSource = patch.coverSource
            if (patch.coverFetchedAt !== undefined) nextDoc.coverFetchedAt = patch.coverFetchedAt
            if (patch.coverMissAt === null) {
                delete nextDoc.coverMissAt
            } else if (patch.coverMissAt !== undefined) {
                nextDoc.coverMissAt = patch.coverMissAt
            }
            const query = existAlbum._id ? { _id: existAlbum._id } : { albumId }
            await this.db.update(query, nextDoc)
            this.invalidateSortCache()
            return nextDoc
        })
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
