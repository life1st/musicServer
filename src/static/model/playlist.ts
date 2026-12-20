import { atom } from 'jotai'
import { Playlist } from '../../types/Playlist'

export const playlistState = atom<{
  list: Playlist[];
  loading: boolean;
}>({
  list: [],
  loading: false,
})
