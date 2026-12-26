import { atom } from 'jotai'
import type { Album, AlbumSort } from '../../types/Album'
import { readStorage, writeStorage } from '../utils/storage'

const ALBUM_SORT_STORAGE_KEY = 'album_sort'
const VALID_SORTS: ReadonlySet<string> = new Set(['default', 'latest', 'pinyin', 'artist', 'year'])

export const getStoredAlbumSort = (): AlbumSort => {
  const raw = readStorage(ALBUM_SORT_STORAGE_KEY)
  if (VALID_SORTS.has(raw)) {
    return raw as AlbumSort
  }
  return 'default'
}

export const saveAlbumSort = (sort: AlbumSort): void => {
  writeStorage(ALBUM_SORT_STORAGE_KEY, sort)
}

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

export const albumSortAtom = atom<AlbumSort>(getStoredAlbumSort())
