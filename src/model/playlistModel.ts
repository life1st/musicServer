import crypto from 'crypto'
import { DB_DIR } from '../utils/path'
import { Playlist } from '../types/Playlist'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { Music } from '../types/Music'
import { libraryModel } from './libraryModel'
import { NeDbRepo } from './baseRepo'

export type PlaylistDoc = Playlist & { _id?: string }

export class PlaylistModel {
  private db: NeDbRepo<PlaylistDoc>

  constructor(dbDir: string = DB_DIR) {
    this.db = new NeDbRepo<PlaylistDoc>(dbDir, 'playlistModel', ['id'])
  }

  stopAutocompaction() {
    this.db.stopAutocompaction()
  }

  async getPlaylists({ page = 0, limit = DEFAULT_LIMIT }: { page?: number; limit?: number } = {}): Promise<PlaylistDoc[]> {
    return this.db.find({}, { skip: Math.max(0, page) * Math.max(1, limit), limit })
  }

  async getPlaylist(id: string, config?: {
    needSongs?: boolean;
  }) {
    const { needSongs = false } = config || {}
    const playlist = await this.db.findOne({ id })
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
    return this.db.insert({
      ...playlist,
      title,
      id,
      createTime,
      updateTime,
      musicIds: Array.isArray(playlist.musicIds) ? playlist.musicIds : [],
    })
  }

  async updatePlaylist(id: string, music: Partial<Music>) {
    const playlist = await this.db.findOne({ id })
    if (!playlist || !music?.id) {
      return false
    }
    const musicIds = Array.isArray(playlist.musicIds) ? playlist.musicIds : []
    const newMusicIds = Array.from(new Set(musicIds.concat(music.id)))
    return (await this.db.update({ id }, {
      ...playlist,
      updateTime: new Date().toISOString(),
      musicIds: newMusicIds,
    })) > 0
  }

  async removeMusicFromAllPlaylists(musicId: string): Promise<number> {
    if (!musicId) return 0
    const matched = await this.db.find({ musicIds: musicId })
    let updated = 0
    for (const doc of matched) {
      const nextIds = (doc.musicIds || []).filter(id => id !== musicId)
      updated += await this.db.update({ id: doc.id }, {
        ...doc,
        updateTime: new Date().toISOString(),
        musicIds: nextIds,
      })
    }
    return updated
  }

  async replaceMusicId(oldId: string, newId: string): Promise<number> {
    if (!oldId || !newId || oldId === newId) return 0
    const matched = await this.db.find({ musicIds: oldId })
    let updated = 0
    for (const doc of matched) {
      const nextIds = Array.from(new Set((doc.musicIds || []).map(id => (id === oldId ? newId : id))))
      updated += await this.db.update({ id: doc.id }, {
        ...doc,
        updateTime: new Date().toISOString(),
        musicIds: nextIds,
      })
    }
    return updated
  }

  async deletePlaylist(id: string) {
    return this.db.remove({ id })
  }
}

const playlistModel = new PlaylistModel()
export { playlistModel }
