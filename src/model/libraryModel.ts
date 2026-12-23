import path from 'path'
import Datastore from '@seald-io/nedb'
import { DB_DIR } from '../utils/path'
import { getDir } from '../utils/file'
import { genMusicKeyword } from '../utils/music'
import { Music } from '../types/Music'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { escapeRegExp, sanitizeSearchQuery } from '../utils/security'

const AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000

export type MusicDoc = Music & { _id?: string }

export class LibraryModel {
    private dbFile: string
    private deletedLibrarydbFile: string
    private db: Datastore<MusicDoc>
    private deletedMusicdb: Datastore<MusicDoc>

    constructor(dbDir: string = DB_DIR) {
        getDir(dbDir)
        this.dbFile = path.resolve(dbDir, 'libraryModel')
        this.deletedLibrarydbFile = path.resolve(dbDir, 'deletedLibraryModel')
        this.db = new Datastore<MusicDoc>({ filename: this.dbFile, autoload: true })
        this.deletedMusicdb = new Datastore<MusicDoc>({ filename: this.deletedLibrarydbFile, autoload: true })

        void this.db.ensureIndexAsync({ fieldName: 'id' })
        void this.db.ensureIndexAsync({ fieldName: 'path' })
        void this.db.ensureIndexAsync({ fieldName: 'albumId' })
        void this.deletedMusicdb.ensureIndexAsync({ fieldName: 'path' })

        if (process.env.NODE_ENV !== 'test') {
            this.db.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
            this.deletedMusicdb.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
        }
    }

    stopAutocompaction() {
        this.db.stopAutocompaction()
        this.deletedMusicdb.stopAutocompaction()
    }

    private async ensureLoaded(): Promise<void> {
        const waits: Promise<void>[] = []
        if (this.db.autoloadPromise) waits.push(this.db.autoloadPromise)
        if (this.deletedMusicdb.autoloadPromise) waits.push(this.deletedMusicdb.autoloadPromise)
        if (waits.length > 0) {
            await Promise.all(waits)
        }
    }

    async getAllPathMeta(): Promise<Map<string, { id: string; size: number; mtimeMs?: number; albumId?: string; path: string }>> {
        await this.ensureLoaded()
        const rows = this.db.getAllData<MusicDoc>()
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

    async getAllDeletedPaths(): Promise<Set<string>> {
        await this.ensureLoaded()
        const rows = this.deletedMusicdb.getAllData<MusicDoc>()
        const paths = new Set<string>()
        for (const doc of rows) {
            if (doc?.path) {
                paths.add(doc.path)
            }
        }
        return paths
    }

    async compactDatafile(): Promise<void> {
        await this.ensureLoaded()
        await this.db.compactDatafileAsync()
    }

    async getMusic(id: string): Promise<MusicDoc | null> {
        if (!id) return null
        return (await this.db.findOneAsync<MusicDoc>({ id })) || null
    }

    async getMusicList(page = 0, limit = DEFAULT_LIMIT): Promise<MusicDoc[]> {
        const rows = await this.db.findAsync<MusicDoc>({}).skip(Math.max(0, page) * Math.max(1, limit)).limit(limit).execAsync()
        return rows as unknown as MusicDoc[]
    }

    async getMusicListBy(params: {
        ids?: string[];
    }): Promise<MusicDoc[]> {
        const { ids } = params
        if (Array.isArray(ids) && ids.length > 0) {
            const rows = await this.db.findAsync<MusicDoc>({ id: { $in: ids } }).execAsync()
            return rows as unknown as MusicDoc[]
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
            const rows = await this.db.findAsync<MusicDoc>(filter).skip(skip).limit(limit).execAsync()
            return rows as unknown as MusicDoc[]
        } else if (title) {
            const safeTitle = sanitizeSearchQuery(title)
            const rows = await this.db.findAsync<MusicDoc>({ title: safeTitle }).skip(skip).limit(limit).execAsync()
            return rows as unknown as MusicDoc[]
        } else if (musicPath) {
            const rows = await this.db.findAsync<MusicDoc>({ path: musicPath }).limit(limit).execAsync()
            return rows as unknown as MusicDoc[]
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
        await this.ensureLoaded()
        let existMusic = await this.db.findOneAsync<MusicDoc>({ id })
        if (!existMusic && music.id !== id) {
            existMusic = await this.db.findOneAsync<MusicDoc>({ id: music.id })
        }
        if (!existMusic && music.path) {
            existMusic = await this.db.findOneAsync<MusicDoc>({ path: music.path })
        }
        const nextDoc: MusicDoc = existMusic
            ? {
                ...existMusic,
                ...music,
                extraInfo: music.extraInfo ?? existMusic.extraInfo ?? {},
            }
            : {
                ...music,
                extraInfo: music.extraInfo ?? {},
            }
        nextDoc.keyword = genMusicKeyword(nextDoc)

        if (existMusic) {
            const query = existMusic._id ? { _id: existMusic._id } : { id: existMusic.id }
            const { numAffected } = await this.db.updateAsync(query, nextDoc, {})
            return numAffected > 0
        }
        return (await this.db.insertAsync(nextDoc)) !== null
    }

    async bulkInsert(tracks: Music[]): Promise<void> {
        if (!Array.isArray(tracks) || tracks.length === 0) return
        const validTracks = tracks.filter(item => Boolean(item?.id?.trim()))
        if (validTracks.length === 0) return
        const docs: MusicDoc[] = validTracks.map(item => ({
            ...item,
            keyword: item.keyword || genMusicKeyword(item),
            extraInfo: item.extraInfo ?? {},
        }))
        await this.db.insertAsync(docs)
    }

    async bulkUpsert(tracks: Music[]): Promise<{ added: number; updated: number }> {
        if (!Array.isArray(tracks) || tracks.length === 0) {
            return { added: 0, updated: 0 }
        }
        await this.ensureLoaded()

        const existingById = new Map<string, MusicDoc>()
        const existingByPath = new Map<string, MusicDoc>()
        for (const doc of this.db.getAllData<MusicDoc>()) {
            if (doc?.id) existingById.set(doc.id, doc)
            if (doc?.path) existingByPath.set(doc.path, doc)
        }

        const toInsert: MusicDoc[] = []
        const insertIndexById = new Map<string, number>()
        const insertIndexByPath = new Map<string, number>()
        const toUpdate: Array<{ _id: string; doc: MusicDoc }> = []
        const updateIndexByDocId = new Map<string, number>()

        for (const track of tracks) {
            if (!track?.id || !track?.path) continue
            const existDoc = existingById.get(track.id) ?? existingByPath.get(track.path)
            if (existDoc && existDoc._id) {
                const nextDoc: MusicDoc = {
                    ...existDoc,
                    ...track,
                    extraInfo: track.extraInfo ?? existDoc.extraInfo ?? {},
                }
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

            const newDoc: MusicDoc = {
                ...track,
                extraInfo: track.extraInfo ?? {},
            }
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
            await this.db.insertAsync(toInsert)
        }
        let updated = 0
        for (const item of toUpdate) {
            const { numAffected } = await this.db.updateAsync({ _id: item._id }, item.doc, {})
            updated += numAffected
        }

        return { added: toInsert.length, updated }
    }

    async deleteMusic(id: string, config?: {
        saveToDel?: boolean;
    }): Promise<number> {
        const { saveToDel = true } = config || {}
        if (saveToDel) {
            const music = await this.db.findOneAsync<MusicDoc>({ id })
            if (music) {
                await this.deletedMusicdb.insertAsync(music)
            }
        }
        return await this.db.removeAsync({ id }, {})
    }

    async deleteByPath(musicPath: string): Promise<number> {
        if (!musicPath) return 0
        return await this.db.removeAsync({ path: musicPath }, { multi: true })
    }

    async deleteByIds(ids: string[]): Promise<number> {
        const validIds = Array.from(new Set(ids.filter(id => Boolean(id && id.trim()))))
        if (validIds.length === 0) return 0
        let total = 0
        const CHUNK_SIZE = 500
        for (let i = 0; i < validIds.length; i += CHUNK_SIZE) {
            const chunk = validIds.slice(i, i + CHUNK_SIZE)
            total += await this.db.removeAsync({ id: { $in: chunk } }, { multi: true })
        }
        return total
    }

    async deleteByPaths(paths: string[]): Promise<number> {
        const validPaths = Array.from(new Set(paths.filter(Boolean)))
        if (validPaths.length === 0) return 0
        let total = 0
        const CHUNK_SIZE = 500
        for (let i = 0; i < validPaths.length; i += CHUNK_SIZE) {
            const chunk = validPaths.slice(i, i + CHUNK_SIZE)
            total += await this.db.removeAsync({ path: { $in: chunk } }, { multi: true })
        }
        return total
    }

    async deleteCorruptEmptyIdWithoutPath(): Promise<number> {
        return await this.db.removeAsync(
            {
                $and: [
                    { $or: [{ id: '' }, { id: { $exists: false } }] },
                    { $or: [{ path: '' }, { path: { $exists: false } }] },
                ],
            },
            { multi: true },
        )
    }

    async getDeletedMusic({ path: musicPath }: { path: string }): Promise<MusicDoc | null> {
        return (await this.deletedMusicdb.findOneAsync<MusicDoc>({ path: musicPath })) || null
    }
}

const libraryModel = new LibraryModel()

export {
    libraryModel,
}
