import { atom } from 'jotai'
import { Music } from '../../types/Music'
import { listState } from '../hooks/useLoadmore'

export const libraryState = atom<listState<Music>>({
  list: [],
  curPage: null,
  loadedPages: [],
  hasMore: false,
})

export const libraryScrollState = atom<number>(0)
