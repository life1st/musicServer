import { DB_DIR } from '../utils/path'
import { genMusicKeyword } from '../utils/music'
import {
    buildTrackTimestampIndex,
    computePinyin,
    sortMusicDocs,
    type TrackTimestampIndex,
} from '../utils/pinyin'
import type { LibrarySort, Music } from '../types/Music'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { escapeRegExp, sanitizeSearchQuery } from '../utils/security'
import { NeDbRepo } from './baseRepo'

export type MusicDoc = Music & { _id?: string }

const enrichSortFields = (doc: MusicDoc, existing?: MusicDoc, now = Date.now()): MusicDoc => {
    const addedAt = existing?.addedAt ?? doc.addedAt ?? now
    return {
        ...doc,
        addedAt,
        titlePinyin: computePinyin(doc.title || ''),
        artistPinyin: computePinyin(doc.artist || ''),
    }
}

export class LibraryModel {
    private db: NeDbRepo<MusicDoc>
    private deletedMusicdb: NeDbRepo<MusicDoc>
    private sortedCache = new Map<LibrarySort, MusicDoc[]>()

    constructor(dbDir: string = DB_DIR) {
        this.db = new NeDbRepo<MusicDoc>(dbDir, 'libraryModel', ['id', 'path', 'albumId'])
        this.deletedMusicdb = new NeDbRepo<MusicDoc>(dbDir, 'deletedLibraryModel', ['path'])
    }

    private invalidateSortCache(): void {
        this.sortedCache.clear()
    }

    stopAutocompaction() {
        this.db.stopAutocompaction()
        this.deletedMusicdb.stopAutocompaction()
    }

    async getAllPathMeta(): Promise<Map<string, { id: string; size: number; mtimeMs?: number; albumId?: string; path: string }>> {
        const rows = await this.db.getAllData()
        const map = new Map<string, { id: string; size: number; mtimeMs?: number; albumId?: string; path: string }>()
        for (const doc of rows) {
            if (!doc?.path) continue
            const sizeNum = Number(doc.size)
            map.set(doc.path, {
                id: doc.id,
                path: doc.path,
                size: Number.isFinite(sizeNum) ? sizeNum : 0,
                ...(typeof doc.mtimeMs === 'number' ? { mtimeMs: doc.mtimeMs } : {}),
                ...(doc.albumId ? { albumId: doc.albumId } : {}),
            })
        }
        return map
    }

    async getAllTrackTimestamps(): Promise<TrackTimestampIndex> {
        const rows = await this.db.getAllData()
        return buildTrackTimestampIndex(rows)
    }

    async getAllDeletedPaths(): Promise<Set<string>> {
        const rows = await this.deletedMusicdb.getAllData()
        const paths = new Set<string>()
        for (const doc of rows) {
            if (doc?.path) {
                paths.add(doc.path)
            }
        }
        return paths
    }

    async compactDatafile(): Promise<void> {
        await this.db.compactDatafile()
    }

    async getMusic(id: string): Promise<MusicDoc | null> {
        if (!id) return null
        return this.db.findOne({ id })
    }

    async getMusicList(page = 0, limit = DEFAULT_LIMIT, sort: LibrarySort = 'default'): Promise<MusicDoc[]> {
        const safeLimit = Math.max(1, limit)
        const skip = Math.max(0, page) * safeLimit
        if (sort === 'default') {
            return this.db.find({}, { skip, limit: safeLimit })
        }
        let sorted = this.sortedCache.get(sort)
        if (!sorted) {
            const allRows = await this.db.getAllData()
            sorted = sortMusicDocs(allRows, sort)
            this.sortedCache.set(sort, sorted)
        }
        return sorted.slice(skip, skip + safeLimit)
    }

    async getMusicListBy(params: {
        ids?: string[];
    }): Promise<MusicDoc[]> {
        const { ids } = params
        if (Array.isArray(ids) && ids.length > 0) {
            return this.db.find({ id: { $in: ids } })
        }
        return []
    }

    async getMusicBy(
        query: {
            keyword?: string;
            title?: string;
            path?: string;
            paths?: string[];
        },
        pageNum = 0,
        limit = DEFAULT_LIMIT,
    ): Promise<MusicDoc[]> {
        const { title, keyword, path: musicPath } = query
        const skip = Math.max(0, pageNum) * Math.max(1, limit)
        if (keyword) {
            const safeKeyword = sanitizeSearchQuery(keyword)
            const words = safeKeyword.toLowerCase().split(/\s+/).filter(Boolean)
            if (words.length === 0) {
                return []
            }
            const conditions = words.map(word => ({
                keyword: { $regex: new RegExp(escapeRegExp(word), 'i') },
            }))
            const filter = conditions.length === 1 ? conditions[0] : { $and: conditions }
            return this.db.find(filter, { skip, limit })
        } else if (title) {
            const safeTitle = sanitizeSearchQuery(title)
            return this.db.find({ title: safeTitle }, { skip, limit })
        } else if (musicPath) {
            return this.db.find({ path: musicPath }, { limit })
        } else {
            console.log(`getMusicBy didn't receive any variable`)
            return []
        }
    }

    async updateMusic(
        music: Music,
        params?: {
            prevId?: string;
        },
    ): Promise<boolean> {
        const { prevId } = params || {}
        const id = prevId || music.id
        if (!id || !music?.id?.trim()) {
            return false
        }
        const { _id: incomingDocId, ...musicPayload } = music as MusicDoc
        let existMusic = incomingDocId ? await this.db.findOne({ _id: incomingDocId }) : null
        if (!existMusic) {
            existMusic = await this.db.findOne({ id })
        }
        if (!existMusic && music.id !== id) {
            existMusic = await this.db.findOne({ id: music.id })
        }
        if (!existMusic && music.path) {
            existMusic = await this.db.findOne({ path: music.path })
        }
        const baseDoc: MusicDoc = existMusic
            ? {
                ...existMusic,
                ...musicPayload,
                extraInfo: musicPayload.extraInfo ?? existMusic.extraInfo ?? {},
            }
            : {
                ...musicPayload,
                extraInfo: musicPayload.extraInfo ?? {},
            }
        const nextDoc = enrichSortFields(baseDoc, existMusic ?? undefined)
        nextDoc.keyword = genMusicKeyword(nextDoc)

        if (existMusic) {
            const query = existMusic._id ? { _id: existMusic._id } : { id: existMusic.id }
            const updated = (await this.db.update(query, nextDoc)) > 0
            if (updated) this.invalidateSortCache()
            return updated
        }
        const inserted = (await this.db.insert(nextDoc)) !== null
        if (inserted) this.invalidateSortCache()
        return inserted
    }

    async bulkInsert(tracks: Music[]): Promise<void> {
        if (!Array.isArray(tracks) || tracks.length === 0) return
        const validTracks = tracks.filter(item => Boolean(item?.id?.trim()))
        if (validTracks.length === 0) return
        const now = Date.now()
        const docs: MusicDoc[] = validTracks.map((item, idx) => {
            const enriched = enrichSortFields({
                ...item,
                keyword: item.keyword || genMusicKeyword(item),
                extraInfo: item.extraInfo ?? {},
            }, undefined, now + idx)
            return enriched
        })
        await this.db.insert(docs)
        this.invalidateSortCache()
    }

    async bulkUpsert(tracks: Music[]): Promise<{ added: number; updated: number }> {
        if (!Array.isArray(tracks) || tracks.length === 0) {
            return { added: 0, updated: 0 }
        }
        const allRows = await this.db.getAllData()

        const existingById = new Map<string, MusicDoc>()
        const existingByPath = new Map<string, MusicDoc>()
        for (const doc of allRows) {
            if (doc?.id) existingById.set(doc.id, doc)
            if (doc?.path) existingByPath.set(doc.path, doc)
        }

        const toInsert: MusicDoc[] = []
        const insertIndexById = new Map<string, number>()
        const insertIndexByPath = new Map<string, number>()
        const toUpdate: Array<{ _id: string; doc: MusicDoc }> = []
        const updateIndexByDocId = new Map<string, number>()

        const now = Date.now()
        let insertSeq = 0
        for (const track of tracks) {
            if (!track?.id || !track?.path) continue
            const { _id: _ignoredDocId, ...trackPayload } = track as MusicDoc
            const existDoc = existingById.get(trackPayload.id) ?? existingByPath.get(trackPayload.path)
            if (existDoc && existDoc._id) {
                const nextDoc = enrichSortFields({
                    ...existDoc,
                    ...trackPayload,
                    extraInfo: trackPayload.extraInfo ?? existDoc.extraInfo ?? {},
                }, existDoc, now)
                nextDoc.keyword = genMusicKeyword(nextDoc)
                if (existDoc.id !== nextDoc.id) existingById.delete(existDoc.id)
                if (existDoc.path !== nextDoc.path) existingByPath.delete(existDoc.path)
                existingById.set(nextDoc.id, nextDoc)
                existingByPath.set(nextDoc.path, nextDoc)

                const prevIdx = updateIndexByDocId.get(existDoc._id)
                if (prevIdx !== undefined) {
                    toUpdate[prevIdx] = { _id: existDoc._id, doc: nextDoc }
                } else {
                    updateIndexByDocId.set(existDoc._id, toUpdate.length)
                    toUpdate.push({ _id: existDoc._id, doc: nextDoc })
                }
                continue
            }

            const newDoc = enrichSortFields({
                ...trackPayload,
                extraInfo: trackPayload.extraInfo ?? {},
            }, undefined, now + insertSeq++)
            newDoc.keyword = genMusicKeyword(newDoc)

            const dupIdx = insertIndexById.get(newDoc.id) ?? insertIndexByPath.get(newDoc.path)
            if (dupIdx !== undefined) {
                toInsert[dupIdx] = newDoc
                insertIndexById.set(newDoc.id, dupIdx)
                insertIndexByPath.set(newDoc.path, dupIdx)
            } else {
                const idx = toInsert.length
                toInsert.push(newDoc)
                insertIndexById.set(newDoc.id, idx)
                insertIndexByPath.set(newDoc.path, idx)
            }
        }

        if (toInsert.length > 0) {
            await this.db.insert(toInsert)
        }
        let updated = 0
        for (const item of toUpdate) {
            updated += await this.db.update({ _id: item._id }, item.doc)
        }
        if (toInsert.length > 0 || updated > 0) {
            this.invalidateSortCache()
        }

        return { added: toInsert.length, updated }
    }

    async deleteMusic(id: string, config?: {
        saveToDel?: boolean;
    }): Promise<number> {
        const { saveToDel = true } = config || {}
        if (saveToDel) {
            const music = await this.db.findOne({ id })
            if (music) {
                await this.deletedMusicdb.insert(music)
            }
        }
        const removed = await this.db.remove({ id })
        if (removed > 0) this.invalidateSortCache()
        return removed
    }

    async deleteByPath(musicPath: string): Promise<number> {
        if (!musicPath) return 0
        const removed = await this.db.remove({ path: musicPath }, { multi: true })
        if (removed > 0) this.invalidateSortCache()
        return removed
    }

    async deleteByIds(ids: string[]): Promise<number> {
        const validIds = Array.from(new Set(ids.filter(id => Boolean(id && id.trim()))))
        if (validIds.length === 0) return 0
        let total = 0
        const CHUNK_SIZE = 500
        for (let i = 0; i < validIds.length; i += CHUNK_SIZE) {
            const chunk = validIds.slice(i, i + CHUNK_SIZE)
            total += await this.db.remove({ id: { $in: chunk } }, { multi: true })
        }
        if (total > 0) this.invalidateSortCache()
        return total
    }

    async deleteByPaths(paths: string[]): Promise<number> {
        const validPaths = Array.from(new Set(paths.filter(Boolean)))
        if (validPaths.length === 0) return 0
        let total = 0
        const CHUNK_SIZE = 500
        for (let i = 0; i < validPaths.length; i += CHUNK_SIZE) {
            const chunk = validPaths.slice(i, i + CHUNK_SIZE)
            total += await this.db.remove({ path: { $in: chunk } }, { multi: true })
        }
        if (total > 0) this.invalidateSortCache()
        return total
    }

    async deleteCorruptEmptyIdWithoutPath(): Promise<number> {
        const removed = await this.db.remove(
            {
                $and: [
                    { $or: [{ id: '' }, { id: { $exists: false } }] },
                    { $or: [{ path: '' }, { path: { $exists: false } }] },
                ],
            },
            { multi: true },
        )
        if (removed > 0) this.invalidateSortCache()
        return removed
    }

    async getDeletedMusic({ path: musicPath }: { path: string }): Promise<MusicDoc | null> {
        return this.deletedMusicdb.findOne({ path: musicPath })
    }
}

const libraryModel = new LibraryModel()

export {
    libraryModel,
}
