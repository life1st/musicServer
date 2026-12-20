import crypto from 'crypto'
import { DatabaseSync } from 'node:sqlite'
import { DB_DIR } from '../utils/path'
import { Playlist } from '../types/Playlist'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { Music } from '../types/Music'
import { libraryModel } from './libraryModel'
import { escapeLike, getDatabase } from './sqliteDb'

export type PlaylistDoc = Playlist & { _id?: string }

const rowToPlaylist = (row: Record<string, any> | undefined): PlaylistDoc | null => {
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
  const doc: PlaylistDoc = {
    id: String(row.id),
    _id: String(row.id),
    title: String(row.title || ''),
    createTime: String(row.createTime || ''),
    updateTime: String(row.updateTime || ''),
    musicIds,
  }
  if (row.coverId) doc.coverId = String(row.coverId)
  if (row.coverUrl) doc.coverUrl = String(row.coverUrl)
  return doc
}

export class PlaylistModel {
  private db: DatabaseSync

  constructor(dbDir: string = DB_DIR) {
    this.db = getDatabase(dbDir)
  }

  stopAutocompaction() {
    // No-op kept for API compatibility.
  }

  async getPlaylists({ page = 0, limit = DEFAULT_LIMIT }: { page?: number; limit?: number } = {}) {
    const offset = Math.max(0, page) * Math.max(1, limit)
    const rows = this.db
      .prepare('SELECT * FROM playlists ORDER BY updateTime DESC LIMIT ? OFFSET ?')
      .all(limit, offset) as Array<Record<string, any>>
    return rows.map(row => rowToPlaylist(row)).filter((p): p is PlaylistDoc => p !== null)
  }

  async getPlaylist(id: string, config?: {
    needSongs?: boolean;
  }) {
    const { needSongs = false } = config || {}
    const row = this.db.prepare('SELECT * FROM playlists WHERE id = ? LIMIT 1').get(id) as Record<string, any> | undefined
    const playlist = rowToPlaylist(row)
    if (!needSongs || !playlist) {
      return playlist
    }
    const songs = await libraryModel.getMusicListBy({ ids: playlist.musicIds })
    return {
      ...playlist,
      songs,
    }
  }

  async createPlaylist(playlist: Partial<Playlist>) {
    const createTime = new Date().toISOString()
    const updateTime = createTime
    const title = String(playlist.title || '').trim() || 'Untitled Playlist'
    const id = crypto.createHash('md5').update(title + createTime + crypto.randomUUID()).digest('hex')
    const musicIds = Array.isArray(playlist.musicIds) ? Array.from(new Set(playlist.musicIds)) : []

    this.db.prepare(`
      INSERT INTO playlists (id, title, createTime, updateTime, coverId, coverUrl, musicIds)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      title,
      createTime,
      updateTime,
      playlist.coverId ? String(playlist.coverId) : null,
      playlist.coverUrl ? String(playlist.coverUrl) : null,
      JSON.stringify(musicIds),
    )

    return {
      id,
      title,
      createTime,
      updateTime,
      ...(playlist.coverId ? { coverId: playlist.coverId } : {}),
      ...(playlist.coverUrl ? { coverUrl: playlist.coverUrl } : {}),
      musicIds,
    } as Playlist
  }

  async updatePlaylist(id: string, music: Partial<Music>) {
    const playlist = await this.getPlaylist(id)
    if (!playlist || !music?.id) {
      return false
    }
    const newMusicIds = Array.from(new Set(playlist.musicIds.concat(music.id)))
    const info = this.db
      .prepare('UPDATE playlists SET updateTime = ?, musicIds = ? WHERE id = ?')
      .run(new Date().toISOString(), JSON.stringify(newMusicIds), id)
    return Number(info.changes) > 0
  }

  async removeMusicFromAllPlaylists(musicId: string): Promise<number> {
    if (!musicId) return 0
    const rows = this.db
      .prepare("SELECT * FROM playlists WHERE musicIds LIKE ? ESCAPE '\\'")
      .all(`%${escapeLike(musicId)}%`) as Array<Record<string, any>>
    let updated = 0
    const stmt = this.db.prepare('UPDATE playlists SET updateTime = ?, musicIds = ? WHERE id = ?')
    const now = new Date().toISOString()
    for (const row of rows) {
      const doc = rowToPlaylist(row)
      if (!doc || !doc.musicIds.includes(musicId)) continue
      const nextIds = doc.musicIds.filter(id => id !== musicId)
      updated += Number(stmt.run(now, JSON.stringify(nextIds), doc.id).changes)
    }
    return updated
  }

  async replaceMusicId(oldId: string, newId: string): Promise<number> {
    if (!oldId || !newId || oldId === newId) return 0
    const rows = this.db
      .prepare("SELECT * FROM playlists WHERE musicIds LIKE ? ESCAPE '\\'")
      .all(`%${escapeLike(oldId)}%`) as Array<Record<string, any>>
    let updated = 0
    const stmt = this.db.prepare('UPDATE playlists SET updateTime = ?, musicIds = ? WHERE id = ?')
    const now = new Date().toISOString()
    for (const row of rows) {
      const doc = rowToPlaylist(row)
      if (!doc || !doc.musicIds.includes(oldId)) continue
      const nextIds = Array.from(new Set(doc.musicIds.map(id => (id === oldId ? newId : id))))
      updated += Number(stmt.run(now, JSON.stringify(nextIds), doc.id).changes)
    }
    return updated
  }

  async deletePlaylist(id: string) {
    const info = this.db.prepare('DELETE FROM playlists WHERE id = ?').run(id)
    return Number(info.changes)
  }
}

const playlistModel = new PlaylistModel()
export { playlistModel }
