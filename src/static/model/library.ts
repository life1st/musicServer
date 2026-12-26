import { atom } from 'jotai'
import type { LibrarySort, Music } from '../../types/Music'
import { listState } from '../hooks/useLoadmore'
import { readStorage, writeStorage } from '../utils/storage'

const LIBRARY_SORT_STORAGE_KEY = 'library_sort'
const VALID_SORTS: ReadonlySet<string> = new Set(['default', 'latest', 'pinyin', 'artist', 'year'])

export const getStoredLibrarySort = (): LibrarySort => {
  const raw = readStorage(LIBRARY_SORT_STORAGE_KEY)
  if (VALID_SORTS.has(raw)) {
    return raw as LibrarySort
  }
  return 'default'
}

export const saveLibrarySort = (sort: LibrarySort): void => {
  writeStorage(LIBRARY_SORT_STORAGE_KEY, sort)
}

export const libraryState = atom<listState<Music>>({
  list: [],
  curPage: null,
  loadedPages: [],
  hasMore: false,
})

export const libraryScrollState = atom<number>(0)

export const librarySortAtom = atom<LibrarySort>(getStoredLibrarySort())
