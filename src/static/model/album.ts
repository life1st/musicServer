import { atom } from 'jotai'
import type { Album } from '../../types/Album'

export const albumState = atom<{
  list: Album[];
  curPage: number | null;
  loadedPages: number[];
  hasMore: boolean;
}>({
  list: [],
  curPage: null,
  loadedPages: [],
  hasMore: true,
})

export const albumPageState = atom<{
  searchText: string;
}>({
  searchText: '',
})

export const albumScrollState = atom<number>(0)
