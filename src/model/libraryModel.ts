import { DatabaseSync } from 'node:sqlite'
import { DB_DIR } from '../utils/path'
import { genMusicKeyword } from '../utils/music'
import { Music } from '../types/Music'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { sanitizeSearchQuery } from '../utils/security'
import { escapeLike, getDatabase, runTransaction } from './sqliteDb'

export type MusicDoc = Music & { _id?: string }

const rowToMusic = (row: Record<string, any> | undefined): MusicDoc | null => {
    if (!row) return null
    let extraInfo: Record<string, any> = {}
    if (typeof row.extraInfo === 'string') {
        try {
            extraInfo = JSON.parse(row.extraInfo)
        } catch {
            extraInfo = {}
        }
    }
    const music: MusicDoc = {
        id: String(row.id),
        _id: String(row.id),
        path: String(row.path),
        title: String(row.title || ''),
        artist: String(row.artist || ''),
        album: String(row.album || ''),
        genre: String(row.genre || ''),
        year: row.year ? String(row.year) : '',
        size: Number(row.size) || 0,
        keyword: String(row.keyword || ''),
        trackNumber: row.trackNumber ? String(row.trackNumber) : '',
        extraInfo,
    }
    if (row.albumId) music.albumId = String(row.albumId)
    if (row.coverId) music.coverId = String(row.coverId)
    if (row.coverUrl) music.coverUrl = String(row.coverUrl)
    return music
}

export class LibraryModel {
    private db: DatabaseSync

    constructor(dbDir: string = DB_DIR) {
        this.db = getDatabase(dbDir)
    }

    stopAutocompaction() {
        // No-op kept for API compatibility; SQLite handles WAL checkpointing automatically.
    }

    async getMusic(id: string): Promise<MusicDoc | null> {
        if (!id) return null
        const row = this.db.prepare('SELECT * FROM music WHERE id = ? LIMIT 1').get(id) as Record<string, any> | undefined
        return rowToMusic(row)
    }

    async getMusicList(page = 0, limit = DEFAULT_LIMIT): Promise<MusicDoc[]> {
        const offset = Math.max(0, page) * Math.max(1, limit)
        const rows = this.db.prepare('SELECT * FROM music LIMIT ? OFFSET ?').all(limit, offset) as Array<Record<string, any>>
        return rows.map(row => rowToMusic(row)).filter((m): m is MusicDoc => m !== null)
    }

    async getMusicListBy(params: {
        ids?: string[];
    }): Promise<MusicDoc[]> {
        const { ids } = params
        if (!Array.isArray(ids) || ids.length === 0) {
            return []
        }
        const placeholders = ids.map(() => '?').join(', ')
        const rows = this.db
            .prepare(`SELECT * FROM music WHERE id IN (${placeholders})`)
            .all(...ids) as Array<Record<string, any>>
        return rows.map(row => rowToMusic(row)).filter((m): m is MusicDoc => m !== null)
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
        const offset = Math.max(0, pageNum) * Math.max(1, limit)

        if (keyword) {
            const safeKeyword = sanitizeSearchQuery(keyword)
            const words = safeKeyword.toLowerCase().split(/\s+/).filter(Boolean)
            if (words.length === 0) {
                return []
            }
            const clauses = words.map(() => "LOWER(keyword) LIKE ? ESCAPE '\\'")
            const params = words.map(word => `%${escapeLike(word)}%`)
            const sql = `SELECT * FROM music WHERE ${clauses.join(' AND ')} LIMIT ? OFFSET ?`
            const rows = this.db.prepare(sql).all(...params, limit, offset) as Array<Record<string, any>>
            return rows.map(row => rowToMusic(row)).filter((m): m is MusicDoc => m !== null)
        }

        if (title) {
            const safeTitle = sanitizeSearchQuery(title)
            const rows = this.db
                .prepare('SELECT * FROM music WHERE title = ? LIMIT ? OFFSET ?')
                .all(safeTitle, limit, offset) as Array<Record<string, any>>
            return rows.map(row => rowToMusic(row)).filter((m): m is MusicDoc => m !== null)
        }

        if (musicPath) {
            const rows = this.db
                .prepare('SELECT * FROM music WHERE path = ? LIMIT ?')
                .all(musicPath, limit) as Array<Record<string, any>>
            return rows.map(row => rowToMusic(row)).filter((m): m is MusicDoc => m !== null)
        }

        console.log(`getMusicBy didn't receive any variable`)
        return []
    }

    async updateMusic(
        music: Music,
        params?: {
            prevId?: string;
        },
    ): Promise<boolean> {
        const { prevId } = params || {}
        const targetId = prevId || music.id
        const existRow = this.db.prepare('SELECT * FROM music WHERE id = ? LIMIT 1').get(targetId) as Record<string, any> | undefined
        const existMusic = rowToMusic(existRow)

        const merged: Music = existMusic
            ? {
                ...existMusic,
                ...music,
                extraInfo: music.extraInfo ?? existMusic.extraInfo ?? {},
            }
            : {
                ...music,
                extraInfo: music.extraInfo ?? {},
            }
        merged.keyword = genMusicKeyword(merged)

        if (existMusic) {
            const info = this.db.prepare(`
                UPDATE music SET
                    id = ?, path = ?, title = ?, artist = ?, album = ?, genre = ?,
                    year = ?, size = ?, albumId = ?, coverId = ?, coverUrl = ?,
                    keyword = ?, trackNumber = ?, extraInfo = ?
                WHERE id = ?
            `).run(
                String(merged.id),
                String(merged.path),
                String(merged.title || ''),
                String(merged.artist || ''),
                String(merged.album || ''),
                String(merged.genre || ''),
                merged.year ? String(merged.year) : '',
                Number(merged.size) || 0,
                merged.albumId ? String(merged.albumId) : null,
                merged.coverId ? String(merged.coverId) : null,
                merged.coverUrl ? String(merged.coverUrl) : null,
                String(merged.keyword || ''),
                merged.trackNumber ? String(merged.trackNumber) : '',
                JSON.stringify(merged.extraInfo || {}),
                String(targetId),
            )
            return Number(info.changes) > 0
        }

        const info = this.db.prepare(`
            INSERT OR REPLACE INTO music (
                id, path, title, artist, album, genre, year, size,
                albumId, coverId, coverUrl, keyword, trackNumber, extraInfo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            String(merged.id),
            String(merged.path),
            String(merged.title || ''),
            String(merged.artist || ''),
            String(merged.album || ''),
            String(merged.genre || ''),
            merged.year ? String(merged.year) : '',
            Number(merged.size) || 0,
            merged.albumId ? String(merged.albumId) : null,
            merged.coverId ? String(merged.coverId) : null,
            merged.coverUrl ? String(merged.coverUrl) : null,
            String(merged.keyword || ''),
            merged.trackNumber ? String(merged.trackNumber) : '',
            JSON.stringify(merged.extraInfo || {}),
        )
        return Number(info.changes) > 0
    }

    async bulkInsert(tracks: Music[]): Promise<void> {
        if (!Array.isArray(tracks) || tracks.length === 0) return
        const stmt = this.db.prepare(`
            INSERT OR REPLACE INTO music (
                id, path, title, artist, album, genre, year, size,
                albumId, coverId, coverUrl, keyword, trackNumber, extraInfo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        runTransaction(this.db, () => {
            for (const item of tracks) {
                stmt.run(
                    String(item.id),
                    String(item.path),
                    String(item.title || ''),
                    String(item.artist || ''),
                    String(item.album || ''),
                    String(item.genre || ''),
                    item.year ? String(item.year) : '',
                    Number(item.size) || 0,
                    item.albumId ? String(item.albumId) : null,
                    item.coverId ? String(item.coverId) : null,
                    item.coverUrl ? String(item.coverUrl) : null,
                    String(item.keyword || genMusicKeyword(item)),
                    item.trackNumber ? String(item.trackNumber) : '',
                    JSON.stringify(item.extraInfo || {}),
                )
            }
        })
    }

    async deleteMusic(id: string, config?: {
        saveToDel?: boolean;
    }): Promise<number> {
        const { saveToDel = true } = config || {}
        if (saveToDel) {
            const music = await this.getMusic(id)
            if (music) {
                this.db.prepare(`
                    INSERT OR REPLACE INTO deleted_music (path, id, data, deletedAt)
                    VALUES (?, ?, ?, ?)
                `).run(
                    music.path,
                    music.id,
                    JSON.stringify(music),
                    new Date().toISOString(),
                )
            }
        }
        const info = this.db.prepare('DELETE FROM music WHERE id = ?').run(id)
        return Number(info.changes)
    }

    async getDeletedMusic({ path: musicPath }: { path: string }): Promise<MusicDoc | null> {
        const row = this.db
            .prepare('SELECT data FROM deleted_music WHERE path = ? LIMIT 1')
            .get(musicPath) as { data?: string } | undefined
        if (!row?.data) return null
        try {
            return JSON.parse(row.data) as MusicDoc
        } catch {
            return null
        }
    }
}

const libraryModel = new LibraryModel()

export {
    libraryModel,
}
