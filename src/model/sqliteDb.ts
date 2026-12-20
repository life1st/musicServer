import fs from 'fs'
import path from 'path'
import { DatabaseSync } from 'node:sqlite'
import { DB_DIR } from '../utils/path'
import { getDir } from '../utils/file'

const dbRegistry = new Map<string, DatabaseSync>()

export const escapeLike = (input: string): string => {
    return input.replace(/[\\%_]/g, '\\$&')
}

export const readLegacyNedbFile = (filePath: string): Array<Record<string, any>> => {
    if (!fs.existsSync(filePath)) {
        return []
    }
    let raw = ''
    try {
        raw = fs.readFileSync(filePath, { encoding: 'utf-8' })
    } catch {
        return []
    }
    if (!raw.trim()) {
        return []
    }

    const docsById = new Map<string, Record<string, any>>()
    let anonCounter = 0

    for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim()
        if (!trimmed) continue
        try {
            const parsed = JSON.parse(trimmed)
            if (!parsed || typeof parsed !== 'object') continue
            if (parsed.$$deleted === true && typeof parsed._id === 'string') {
                docsById.delete(parsed._id)
                continue
            }
            if (parsed.$$indexCreated || parsed.$$indexRemoved) {
                continue
            }
            const key = typeof parsed._id === 'string' && parsed._id
                ? parsed._id
                : `__anon_${anonCounter++}`
            docsById.set(key, parsed)
        } catch {
            // Skip malformed JSONL line
        }
    }

    return Array.from(docsById.values())
}

const initSchema = (db: DatabaseSync) => {
    db.exec('PRAGMA busy_timeout = 5000;')
    try {
        db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;')
    } catch {
        try {
            db.exec('PRAGMA journal_mode = DELETE;')
        } catch {
            // keep default journal mode on restrictive filesystems (e.g. NFS/SMB)
        }
    }
    db.exec(`
        CREATE TABLE IF NOT EXISTS music (
            id TEXT PRIMARY KEY,
            path TEXT UNIQUE,
            title TEXT NOT NULL DEFAULT '',
            artist TEXT NOT NULL DEFAULT '',
            album TEXT NOT NULL DEFAULT '',
            genre TEXT NOT NULL DEFAULT '',
            year TEXT DEFAULT '',
            size INTEGER NOT NULL DEFAULT 0,
            albumId TEXT,
            coverId TEXT,
            coverUrl TEXT,
            keyword TEXT NOT NULL DEFAULT '',
            trackNumber TEXT DEFAULT '',
            extraInfo TEXT NOT NULL DEFAULT '{}'
        );
        CREATE INDEX IF NOT EXISTS idx_music_path ON music(path);
        CREATE INDEX IF NOT EXISTS idx_music_albumId ON music(albumId);
        CREATE INDEX IF NOT EXISTS idx_music_title ON music(title);

        CREATE VIRTUAL TABLE IF NOT EXISTS music_fts USING fts5(
            id UNINDEXED,
            keyword,
            tokenize='unicode61'
        );

        CREATE TRIGGER IF NOT EXISTS trg_music_ai AFTER INSERT ON music BEGIN
            INSERT INTO music_fts(id, keyword) VALUES (new.id, new.keyword);
        END;

        CREATE TRIGGER IF NOT EXISTS trg_music_au AFTER UPDATE ON music BEGIN
            DELETE FROM music_fts WHERE id = old.id;
            INSERT INTO music_fts(id, keyword) VALUES (new.id, new.keyword);
        END;

        CREATE TRIGGER IF NOT EXISTS trg_music_ad AFTER DELETE ON music BEGIN
            DELETE FROM music_fts WHERE id = old.id;
        END;

        CREATE TABLE IF NOT EXISTS deleted_music (
            path TEXT PRIMARY KEY,
            id TEXT,
            data TEXT NOT NULL DEFAULT '{}',
            deletedAt TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS albums (
            albumId TEXT PRIMARY KEY,
            name TEXT NOT NULL DEFAULT '',
            artist TEXT NOT NULL DEFAULT '',
            year TEXT,
            coverId TEXT,
            coverUrl TEXT,
            musicIds TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX IF NOT EXISTS idx_albums_name ON albums(name);
        CREATE INDEX IF NOT EXISTS idx_albums_artist ON albums(artist);

        CREATE TABLE IF NOT EXISTS playlists (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL DEFAULT '',
            createTime TEXT NOT NULL,
            updateTime TEXT NOT NULL,
            coverId TEXT,
            coverUrl TEXT,
            musicIds TEXT NOT NULL DEFAULT '[]'
        );
    `)
}

const getCount = (db: DatabaseSync, table: string): number => {
    const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt: number } | undefined
    return Number(row?.cnt || 0)
}

const runInTransaction = (db: DatabaseSync, fn: () => void) => {
    db.exec('BEGIN')
    try {
        fn()
        db.exec('COMMIT')
    } catch (err) {
        try {
            db.exec('ROLLBACK')
        } catch {
            // ignore rollback error
        }
        throw err
    }
}

export const migrateLegacyNedb = (db: DatabaseSync, dbDir: string) => {
    if (getCount(db, 'music') === 0) {
        const legacyMusic = readLegacyNedbFile(path.resolve(dbDir, 'libraryModel'))
        if (legacyMusic.length > 0) {
            const stmt = db.prepare(`
                INSERT OR REPLACE INTO music (
                    id, path, title, artist, album, genre, year, size,
                    albumId, coverId, coverUrl, keyword, trackNumber, extraInfo
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `)
            runInTransaction(db, () => {
                for (const doc of legacyMusic) {
                    if (!doc.id || !doc.path) continue
                    stmt.run(
                        String(doc.id),
                        String(doc.path),
                        String(doc.title || ''),
                        String(doc.artist || ''),
                        String(doc.album || ''),
                        String(doc.genre || ''),
                        doc.year ? String(doc.year) : '',
                        Number(doc.size) || 0,
                        doc.albumId ? String(doc.albumId) : null,
                        doc.coverId ? String(doc.coverId) : null,
                        doc.coverUrl ? String(doc.coverUrl) : null,
                        String(doc.keyword || ''),
                        doc.trackNumber ? String(doc.trackNumber) : '',
                        JSON.stringify(doc.extraInfo || {}),
                    )
                }
            })
        }
    }

    if (getCount(db, 'deleted_music') === 0) {
        const legacyDeleted = readLegacyNedbFile(path.resolve(dbDir, 'deletedLibraryModel'))
        if (legacyDeleted.length > 0) {
            const stmt = db.prepare(`
                INSERT OR REPLACE INTO deleted_music (path, id, data, deletedAt)
                VALUES (?, ?, ?, ?)
            `)
            const now = new Date().toISOString()
            runInTransaction(db, () => {
                for (const doc of legacyDeleted) {
                    if (!doc.path) continue
                    stmt.run(
                        String(doc.path),
                        doc.id ? String(doc.id) : null,
                        JSON.stringify(doc),
                        now,
                    )
                }
            })
        }
    }

    if (getCount(db, 'albums') === 0) {
        const legacyAlbums = readLegacyNedbFile(path.resolve(dbDir, 'albumModel'))
        if (legacyAlbums.length > 0) {
            const stmt = db.prepare(`
                INSERT OR REPLACE INTO albums (
                    albumId, name, artist, year, coverId, coverUrl, musicIds
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
            `)
            runInTransaction(db, () => {
                for (const doc of legacyAlbums) {
                    if (!doc.albumId) continue
                    const musicIds = Array.isArray(doc.musicIds) ? Array.from(new Set(doc.musicIds.map(String))) : []
                    stmt.run(
                        String(doc.albumId),
                        String(doc.name || ''),
                        String(doc.artist || ''),
                        doc.year ? String(doc.year) : null,
                        doc.coverId ? String(doc.coverId) : null,
                        doc.coverUrl ? String(doc.coverUrl) : null,
                        JSON.stringify(musicIds),
                    )
                }
            })
        }
    }

    if (getCount(db, 'playlists') === 0) {
        const legacyPlaylists = readLegacyNedbFile(path.resolve(dbDir, 'playlistModel'))
        if (legacyPlaylists.length > 0) {
            const stmt = db.prepare(`
                INSERT OR REPLACE INTO playlists (
                    id, title, createTime, updateTime, coverId, coverUrl, musicIds
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
            `)
            const now = new Date().toISOString()
            runInTransaction(db, () => {
                for (const doc of legacyPlaylists) {
                    if (!doc.id) continue
                    const musicIds = Array.isArray(doc.musicIds) ? Array.from(new Set(doc.musicIds.map(String))) : []
                    stmt.run(
                        String(doc.id),
                        String(doc.title || ''),
                        String(doc.createTime || now),
                        String(doc.updateTime || now),
                        doc.coverId ? String(doc.coverId) : null,
                        doc.coverUrl ? String(doc.coverUrl) : null,
                        JSON.stringify(musicIds),
                    )
                }
            })
        }
    }
}

export const getDatabase = (dbDir: string = DB_DIR): DatabaseSync => {
    const resolvedDir = path.resolve(dbDir)
    const existing = dbRegistry.get(resolvedDir)
    if (existing) {
        return existing
    }
    getDir(resolvedDir)
    const dbPath = path.join(resolvedDir, 'musicServer.sqlite')
    let db: DatabaseSync
    try {
        db = new DatabaseSync(dbPath)
    } catch (err) {
        const uid = typeof process.getuid === 'function' ? process.getuid() : 'n/a'
        const gid = typeof process.getgid === 'function' ? process.getgid() : 'n/a'
        console.error(
            `[sqlite] failed to open database at "${dbPath}" (uid=${uid}, gid=${gid}). ` +
            'Please verify the directory exists and is writable by the current user.',
            err,
        )
        throw err
    }
    initSchema(db)
    migrateLegacyNedb(db, resolvedDir)
    dbRegistry.set(resolvedDir, db)
    return db
}

export const closeDatabase = (dbDir: string = DB_DIR): void => {
    const resolvedDir = path.resolve(dbDir)
    const existing = dbRegistry.get(resolvedDir)
    if (!existing) return
    try {
        existing.close()
    } catch {
        // ignore close error
    }
    dbRegistry.delete(resolvedDir)
}

export const runTransaction = runInTransaction
