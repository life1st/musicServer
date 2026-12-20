import axios from "axios"
import { Playlist } from '../../types/Playlist'
export const getPlaylists = (pageNum: number) => {
    const url = '/api/playlists'

    return axios.get(url, { params: { page: pageNum } })
}

export const getPlaylist = (id) => {
    const url = '/api/playlist/' + id

    return axios.get(url, { params: {needSongs: true} })
}

export const createPlaylist = (playlist: Omit<
    Playlist, 'updateTime' | 'createTime' | 'id' | 'musicIds'
>) => {
    const url = '/api/playlist'

    return axios.post(url, playlist)
}

export const updatePlaylist = (id, playlist: Playlist) => {
    const url = '/api/playlist/' + id

    return axios.post(url, playlist)
}

export const deletePlaylist = (id) => {
    const url = `/api/playlist/` + id

    return axios.delete(url)
}

export const addMusicToPlaylist = (playlistId: string, musicId: string) => {
    const url = `/api/playlist/${encodeURIComponent(playlistId)}`

    return axios.post(url, { id: musicId })
}
