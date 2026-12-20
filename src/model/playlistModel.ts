import crypto from 'crypto'
import path from 'path'
import Datastore from '@seald-io/nedb'
import { DB_DIR } from '../utils/path'
import { getDir } from '../utils/file'
import { Playlist } from '../types/Playlist'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { Music } from '../types/Music'
import { libraryModel } from './libraryModel'

const AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000

export type PlaylistDoc = Playlist & { _id?: string }

export class PlaylistModel {
  private dbFile: string
  private db: Datastore<PlaylistDoc>

  constructor(dbDir: string = DB_DIR) {
    getDir(dbDir)
    this.dbFile = path.resolve(dbDir, 'playlistModel')
    this.db = new Datastore<PlaylistDoc>({ filename: this.dbFile, autoload: true })
    void this.db.ensureIndexAsync({ fieldName: 'id' })
    if (process.env.NODE_ENV !== 'test') {
      this.db.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
    }
  }

  stopAutocompaction() {
    this.db.stopAutocompaction()
  }

  async getPlaylists({ page = 0, limit = DEFAULT_LIMIT }: { page?: number; limit?: number } = {}): Promise<PlaylistDoc[]> {
    const rows = await this.db
      .findAsync<PlaylistDoc>({})
      .skip(Math.max(0, page) * Math.max(1, limit))
      .limit(limit)
      .execAsync()
    return rows as unknown as PlaylistDoc[]
  }

  async getPlaylist(id: string, config?: {
    needSongs?: boolean;
  }) {
    const { needSongs = false } = config || {}
    const playlist = (await this.db.findOneAsync<PlaylistDoc>({ id })) || null
    if (!needSongs || !playlist) {
      return playlist
    }
    const { musicIds } = playlist
    const songs = await libraryModel.getMusicListBy({ ids: musicIds })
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
    return this.db.insertAsync({
      ...playlist,
      title,
      id,
      createTime,
      updateTime,
      musicIds: Array.isArray(playlist.musicIds) ? playlist.musicIds : [],
    })
  }

  async updatePlaylist(id: string, music: Partial<Music>) {
    const playlist = await this.db.findOneAsync<PlaylistDoc>({ id })
    if (!playlist || !music?.id) {
      return false
    }
    const musicIds = Array.isArray(playlist.musicIds) ? playlist.musicIds : []
    const newMusicIds = Array.from(new Set(musicIds.concat(music.id)))
    const { numAffected } = await this.db.updateAsync({ id }, {
      ...playlist,
      updateTime: new Date().toISOString(),
      musicIds: newMusicIds,
    }, {})
    return numAffected > 0
  }

  async removeMusicFromAllPlaylists(musicId: string): Promise<number> {
    if (!musicId) return 0
    const matched = (await this.db.findAsync<PlaylistDoc>({ musicIds: musicId }).execAsync()) as unknown as PlaylistDoc[]
    let updated = 0
    for (const doc of matched) {
      const nextIds = (doc.musicIds || []).filter(id => id !== musicId)
      const { numAffected } = await this.db.updateAsync({ id: doc.id }, {
        ...doc,
        updateTime: new Date().toISOString(),
        musicIds: nextIds,
      }, {})
      updated += numAffected
    }
    return updated
  }

  async replaceMusicId(oldId: string, newId: string): Promise<number> {
    if (!oldId || !newId || oldId === newId) return 0
    const matched = (await this.db.findAsync<PlaylistDoc>({ musicIds: oldId }).execAsync()) as unknown as PlaylistDoc[]
    let updated = 0
    for (const doc of matched) {
      const nextIds = Array.from(new Set((doc.musicIds || []).map(id => (id === oldId ? newId : id))))
      const { numAffected } = await this.db.updateAsync({ id: doc.id }, {
        ...doc,
        updateTime: new Date().toISOString(),
        musicIds: nextIds,
      }, {})
      updated += numAffected
    }
    return updated
  }

  async deletePlaylist(id: string) {
    return this.db.removeAsync({ id }, {})
  }
}

const playlistModel = new PlaylistModel()
export { playlistModel }
