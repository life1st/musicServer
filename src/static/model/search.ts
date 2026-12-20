import { atom } from 'jotai'
import { Music } from '../../types/Music'
import { listState } from '../hooks/useLoadmore'

export const searchListState = atom<listState<Music>>({
  list: [],
  curPage: null,
  hasMore: true,
  loadedPages: [],
})

export const searchPageState = atom<{
  scrollTop: number;
  searchText: string;
}>({
  scrollTop: 0,
  searchText: '',
})
