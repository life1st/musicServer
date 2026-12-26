import type { Album, AlbumSort } from '../../types/Album'

export const ALBUM_LIST_CACHE_TTL_MS = 5 * 60 * 1000

export interface AlbumBucketCache {
  list: Album[];
  curPage: number;
  loadedPages: number[];
  hasMore: boolean;
  refreshKey: number;
  fetchedAt: number;
}

const albumBuckets = new Map<AlbumSort, AlbumBucketCache>()
const inFlightAlbumPages = new Map<string, Promise<Album[] | null>>()

export const getAlbumBucketCache = (
  sort: AlbumSort,
  refreshKey: number,
  now = Date.now(),
): { entry: AlbumBucketCache; fresh: boolean } | null => {
  const entry = albumBuckets.get(sort)
  if (!entry) return null
  if (entry.refreshKey !== refreshKey) {
    albumBuckets.delete(sort)
    return null
  }
  const fresh = now - entry.fetchedAt < ALBUM_LIST_CACHE_TTL_MS
  return { entry, fresh }
}

export const setAlbumBucketCache = (
  sort: AlbumSort,
  entry: AlbumBucketCache,
): void => {
  albumBuckets.set(sort, entry)
}

export const invalidateAlbumListCache = (): void => {
  albumBuckets.clear()
  inFlightAlbumPages.clear()
}

export const dedupeAlbumPageFetch = (
  key: string,
  fetcher: () => Promise<Album[] | null>,
): Promise<Album[] | null> => {
  const existing = inFlightAlbumPages.get(key)
  if (existing) return existing
  const promise = fetcher().finally(() => {
    if (inFlightAlbumPages.get(key) === promise) {
      inFlightAlbumPages.delete(key)
    }
  })
  inFlightAlbumPages.set(key, promise)
  return promise
}
