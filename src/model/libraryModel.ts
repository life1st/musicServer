import path from 'path'
import Nedb from 'nedb-promises'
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
    private db: Nedb<MusicDoc>
    private deletedMusicdb: Nedb<MusicDoc>

    constructor(dbDir: string = DB_DIR) {
        getDir(dbDir)
        this.dbFile = path.resolve(dbDir, 'libraryModel')
        this.deletedLibrarydbFile = path.resolve(dbDir, 'deletedLibraryModel')
        this.db = Nedb.create(this.dbFile)
        this.deletedMusicdb = Nedb.create(this.deletedLibrarydbFile)

        void this.db.ensureIndex({ fieldName: 'id' })
        void this.db.ensureIndex({ fieldName: 'path' })
        void this.db.ensureIndex({ fieldName: 'albumId' })
        void this.deletedMusicdb.ensureIndex({ fieldName: 'path' })

        if (process.env.NODE_ENV !== 'test') {
            this.db.persistence.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
            this.deletedMusicdb.persistence.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
        }
    }

    stopAutocompaction() {
        this.db.persistence.stopAutocompaction()
        this.deletedMusicdb.persistence.stopAutocompaction()
    }

    async getMusic(id: string): Promise<MusicDoc | null> {
        return this.db.findOne<MusicDoc>({ id })
    }

    async getMusicList(page = 0, limit = DEFAULT_LIMIT): Promise<MusicDoc[]> {
        return this.db.find<MusicDoc>({}).skip(page * limit).limit(limit).exec()
    }

    async getMusicListBy(params: {
        ids?: string[];
    }): Promise<MusicDoc[]> {
        const { ids } = params
        if (Array.isArray(ids) && ids.length > 0) {
            return this.db.find<MusicDoc>({ id: { $in: ids } }).exec()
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
            return this.db.find<MusicDoc>(filter).skip(pageNum * limit).limit(limit).exec()
        } else if (title) {
            const safeTitle = sanitizeSearchQuery(title)
            return this.db.find<MusicDoc>({ title: safeTitle }).skip(pageNum * limit).limit(limit).exec()
        } else if (musicPath) {
            return this.db.find<MusicDoc>({ path: musicPath }).limit(limit).exec()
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
        music.keyword = genMusicKeyword(music)
        const id = prevId || music.id
        const existMusic = await this.db.findOne<MusicDoc>({ id })
        if (existMusic) {
            return await this.db.update({ id }, {
                ...existMusic,
                ...music,
            }, {}) > 0
        }
        return (await this.db.insert(music)) !== null
    }

    async deleteMusic(id: string, config?: {
        saveToDel?: boolean;
    }): Promise<number> {
        const { saveToDel = true } = config || {}
        if (saveToDel) {
            const music = await this.db.findOne<MusicDoc>({ id })
            if (music) {
                await this.deletedMusicdb.insert(music)
            }
        }
        return this.db.remove({ id }, {})
    }

    async getDeletedMusic({ path: musicPath }: { path: string }): Promise<MusicDoc | null> {
        return this.deletedMusicdb.findOne<MusicDoc>({ path: musicPath })
    }
}

const libraryModel = new LibraryModel()

export {
    libraryModel,
}
