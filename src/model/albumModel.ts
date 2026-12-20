import { DatabaseSync } from 'node:sqlite'
import { DB_DIR } from '../utils/path'
import { libraryModel } from './libraryModel'
import { Album } from '../types/Album'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { escapeLike, getDatabase, runTransaction } from './sqliteDb'

export type AlbumDoc = Album & { _id?: string }

const rowToAlbum = (row: Record<string, any> | undefined): AlbumDoc | null => {
    if (!row) return null
    let musicIds: string[] = []
    if (typeof row.musicIds === 'string') {
        try {
            const parsed = JSON.parse(row.musicIds)
            if (Array.isArray(parsed)) {
                musicIds = parsed.map(String)
            }
        } catch {
            musicIds = []
        }
    }
    const album: AlbumDoc = {
        albumId: String(row.albumId),
        _id: String(row.albumId),
        name: String(row.name || ''),
        artist: String(row.artist || ''),
        musicIds,
    }
    if (row.year) album.year = String(row.year)
    if (row.coverId) album.coverId = String(row.coverId)
    if (row.coverUrl) album.coverUrl = String(row.coverUrl)
    return album
}

const extractSearchTerm = (val: unknown): string | null => {
    if (typeof val === 'string' && val.trim()) {
        return val.trim()
    }
    if (val && typeof val === 'object' && '$regex' in val) {
        const reg = (val as { $regex?: unknown }).$regex
        if (reg instanceof RegExp) {
            return reg.source.replace(/\\([.*+?^${}()|[\]\\])/g, '$1')
        }
        if (typeof reg === 'string' && reg.trim()) {
            return reg.trim()
        }
    }
    return null
}

export class AlbumModel {
    private db: DatabaseSync
    private albumLocks = new Map<string, Promise<unknown>>()

    constructor(dbDir: string = DB_DIR) {
        this.db = getDatabase(dbDir)
    }

    stopAutocompaction() {
        // No-op kept for API compatibility.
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
        const row = this.db.prepare('SELECT * FROM albums WHERE albumId = ? LIMIT 1').get(id) as Record<string, any> | undefined
        const album = rowToAlbum(row)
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
        const offset = Math.max(0, pageNum) * Math.max(1, limit)
        const whereClauses: string[] = []
        const params: string[] = []

        if (Array.isArray(condition.$or) && condition.$or.length > 0) {
            const orClauses: string[] = []
            for (const sub of condition.$or) {
                const nameTerm = extractSearchTerm(sub?.name)
                if (nameTerm !== null) {
                    orClauses.push("LOWER(name) LIKE ? ESCAPE '\\'")
                    params.push(`%${escapeLike(nameTerm.toLowerCase())}%`)
                }
                const artistTerm = extractSearchTerm(sub?.artist)
                if (artistTerm !== null) {
                    orClauses.push("LOWER(artist) LIKE ? ESCAPE '\\'")
                    params.push(`%${escapeLike(artistTerm.toLowerCase())}%`)
                }
            }
            if (orClauses.length > 0) {
                whereClauses.push(`(${orClauses.join(' OR ')})`)
            }
        } else {
            const nameTerm = extractSearchTerm(condition.name)
            if (nameTerm !== null) {
                whereClauses.push("LOWER(name) LIKE ? ESCAPE '\\'")
                params.push(`%${escapeLike(nameTerm.toLowerCase())}%`)
            }
            const artistTerm = extractSearchTerm(condition.artist)
            if (artistTerm !== null) {
                whereClauses.push("LOWER(artist) LIKE ? ESCAPE '\\'")
                params.push(`%${escapeLike(artistTerm.toLowerCase())}%`)
            }
        }

        const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''
        const rows = this.db
            .prepare(`SELECT * FROM albums ${whereSql} LIMIT ? OFFSET ?`)
            .all(...params, limit, offset) as Array<Record<string, any>>
        return rows.map(row => rowToAlbum(row)).filter((a): a is AlbumDoc => a !== null)
    }

    async bulkInsert(albums: Album[]): Promise<void> {
        if (!Array.isArray(albums) || albums.length === 0) return
        const stmt = this.db.prepare(`
            INSERT OR REPLACE INTO albums (
                albumId, name, artist, year, coverId, coverUrl, musicIds
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        runTransaction(this.db, () => {
            for (const item of albums) {
                stmt.run(
                    String(item.albumId),
                    String(item.name || ''),
                    String(item.artist || ''),
                    item.year ? String(item.year) : null,
                    item.coverId ? String(item.coverId) : null,
                    item.coverUrl ? String(item.coverUrl) : null,
                    JSON.stringify(Array.isArray(item.musicIds) ? Array.from(new Set(item.musicIds)) : []),
                )
            }
        })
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
            const existRow = this.db.prepare('SELECT * FROM albums WHERE albumId = ? LIMIT 1').get(albumId) as Record<string, any> | undefined
            const existAlbum = rowToAlbum(existRow)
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

                const info = this.db.prepare(`
                    UPDATE albums SET
                        name = ?, artist = ?, year = ?, coverId = ?, coverUrl = ?, musicIds = ?
                    WHERE albumId = ?
                `).run(
                    String(merged.name || ''),
                    String(merged.artist || ''),
                    merged.year ? String(merged.year) : null,
                    merged.coverId ? String(merged.coverId) : null,
                    merged.coverUrl ? String(merged.coverUrl) : null,
                    JSON.stringify(merged.musicIds),
                    albumId,
                )
                return Number(info.changes) > 0
            }

            const newMusicIds = musicId
                ? [musicId]
                : (Array.isArray(incoming.musicIds) ? Array.from(new Set(incoming.musicIds)) : [])
            const info = this.db.prepare(`
                INSERT INTO albums (albumId, name, artist, year, coverId, coverUrl, musicIds)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).run(
                albumId,
                String(incoming.name || ''),
                String(incoming.artist || ''),
                incoming.year ? String(incoming.year) : null,
                incoming.coverId ? String(incoming.coverId) : null,
                incoming.coverUrl ? String(incoming.coverUrl) : null,
                JSON.stringify(newMusicIds),
            )
            return Number(info.changes) > 0
        })
    }

    async removeMusicFromAlbum(albumId: string, musicId: string): Promise<boolean> {
        return this.withAlbumLock(albumId, async () => {
            const existRow = this.db.prepare('SELECT * FROM albums WHERE albumId = ? LIMIT 1').get(albumId) as Record<string, any> | undefined
            const album = rowToAlbum(existRow)
            if (!album) {
                return false
            }
            const newMusicIds = album.musicIds.filter(id => id !== musicId)
            const info = this.db
                .prepare('UPDATE albums SET musicIds = ? WHERE albumId = ?')
                .run(JSON.stringify(newMusicIds), albumId)
            return Number(info.changes) > 0
        })
    }

    async replaceMusicId(oldId: string, newId: string, albumId?: string): Promise<number> {
        if (!oldId || !newId || oldId === newId) {
            return 0
        }
        const rows = albumId
            ? this.db.prepare('SELECT * FROM albums WHERE albumId = ?').all(albumId) as Array<Record<string, any>>
            : this.db.prepare('SELECT * FROM albums WHERE musicIds LIKE ? ESCAPE \'\\\'').all(`%${escapeLike(oldId)}%`) as Array<Record<string, any>>

        let updated = 0
        for (const row of rows) {
            const doc = rowToAlbum(row)
            if (!doc || !doc.musicIds.includes(oldId)) continue
            await this.withAlbumLock(doc.albumId, async () => {
                const latestRow = this.db.prepare('SELECT * FROM albums WHERE albumId = ? LIMIT 1').get(doc.albumId) as Record<string, any> | undefined
                const latest = rowToAlbum(latestRow)
                if (!latest || !latest.musicIds.includes(oldId)) return
                const nextIds = Array.from(new Set(latest.musicIds.map(id => (id === oldId ? newId : id))))
                const info = this.db
                    .prepare('UPDATE albums SET musicIds = ? WHERE albumId = ?')
                    .run(JSON.stringify(nextIds), doc.albumId)
                updated += Number(info.changes)
            })
        }
        return updated
    }

    async deleteEmptyAlbums(): Promise<number> {
        const info = this.db
            .prepare("DELETE FROM albums WHERE musicIds = '[]' OR musicIds = '' OR musicIds IS NULL")
            .run()
        return Number(info.changes)
    }

    async deleteAlbum(id?: string, config?: {
        _id?: string;
    }): Promise<boolean> {
        const targetId = id || config?._id
        if (!targetId) {
            return false
        }
        const info = this.db.prepare('DELETE FROM albums WHERE albumId = ?').run(targetId)
        return Number(info.changes) > 0
    }
}

const albumModel = new AlbumModel()

export { albumModel }
