import type { LibrarySort, Music } from '../../types/Music'
import type { UnifiedPlaylist } from '../../types/analytics'

export const LIBRARY_LIST_CACHE_TTL_MS = 5 * 60 * 1000
export const RECOMMENDATIONS_CACHE_TTL_MS = 5 * 60 * 1000
export const PLAYLISTS_CACHE_TTL_MS = 2 * 60 * 1000

export interface LibraryBucketCache {
  list: Music[];
  curPage: number;
  loadedPages: number[];
  hasMore: boolean;
  refreshKey: number;
  fetchedAt: number;
}

export interface RecommendationsCacheEntry {
  recommendations: UnifiedPlaylist[];
  pinned: UnifiedPlaylist[];
  refreshKey: number;
  fetchedAt: number;
}

const libraryBuckets = new Map<LibrarySort, LibraryBucketCache>()
const inFlightLibraryPages = new Map<string, Promise<Music[] | null>>()

let recommendationsCache: RecommendationsCacheEntry | null = null
let inFlightRecommendations: Promise<RecommendationsCacheEntry | null> | null = null

let playlistsFetchedAt = 0
let playlistsRefreshKey = -1
let inFlightPlaylists: Promise<unknown> | null = null

export const getLibraryBucketCache = (
  sort: LibrarySort,
  refreshKey: number,
  now = Date.now(),
): { entry: LibraryBucketCache; fresh: boolean } | null => {
  const entry = libraryBuckets.get(sort)
  if (!entry) return null
  if (entry.refreshKey !== refreshKey) {
    libraryBuckets.delete(sort)
    return null
  }
  const fresh = now - entry.fetchedAt < LIBRARY_LIST_CACHE_TTL_MS
  return { entry, fresh }
}

export const setLibraryBucketCache = (
  sort: LibrarySort,
  entry: LibraryBucketCache,
): void => {
  libraryBuckets.set(sort, entry)
}

export const removeMusicFromLibraryCache = (musicId: string): void => {
  if (!musicId) return
  for (const [sort, bucket] of libraryBuckets.entries()) {
    const filtered = bucket.list.filter(item => item.id !== musicId)
    if (filtered.length !== bucket.list.length) {
      libraryBuckets.set(sort, { ...bucket, list: filtered })
    }
  }
}

export const invalidateLibraryListCache = (): void => {
  libraryBuckets.clear()
  inFlightLibraryPages.clear()
}

export const dedupeLibraryPageFetch = (
  key: string,
  fetcher: () => Promise<Music[] | null>,
): Promise<Music[] | null> => {
  const existing = inFlightLibraryPages.get(key)
  if (existing) return existing
  const promise = fetcher().finally(() => {
    if (inFlightLibraryPages.get(key) === promise) {
      inFlightLibraryPages.delete(key)
    }
  })
  inFlightLibraryPages.set(key, promise)
  return promise
}

export const getRecommendationsCache = (
  refreshKey: number,
  now = Date.now(),
): { entry: RecommendationsCacheEntry; fresh: boolean } | null => {
  if (!recommendationsCache) return null
  if (recommendationsCache.refreshKey !== refreshKey) {
    recommendationsCache = null
    return null
  }
  const fresh = now - recommendationsCache.fetchedAt < RECOMMENDATIONS_CACHE_TTL_MS
  return { entry: recommendationsCache, fresh }
}

export const setRecommendationsCache = (entry: RecommendationsCacheEntry): void => {
  recommendationsCache = entry
}

export const invalidateRecommendationsCache = (): void => {
  recommendationsCache = null
}

export const dedupeRecommendationsFetch = (
  fetcher: () => Promise<RecommendationsCacheEntry | null>,
): Promise<RecommendationsCacheEntry | null> => {
  if (inFlightRecommendations) return inFlightRecommendations
  const promise = fetcher().finally(() => {
    if (inFlightRecommendations === promise) {
      inFlightRecommendations = null
    }
  })
  inFlightRecommendations = promise
  return promise
}

export const isPlaylistsCacheFresh = (
  refreshKey: number,
  now = Date.now(),
): boolean => {
  if (playlistsFetchedAt <= 0) return false
  if (playlistsRefreshKey !== refreshKey) return false
  return now - playlistsFetchedAt < PLAYLISTS_CACHE_TTL_MS
}

export const markPlaylistsCacheFetched = (refreshKey: number, now = Date.now()): void => {
  playlistsFetchedAt = now
  playlistsRefreshKey = refreshKey
}

export const invalidatePlaylistsCache = (): void => {
  playlistsFetchedAt = 0
  playlistsRefreshKey = -1
}

export const dedupePlaylistsFetch = <T>(fetcher: () => Promise<T>): Promise<T> => {
  if (inFlightPlaylists) return inFlightPlaylists as Promise<T>
  const promise = fetcher().finally(() => {
    if (inFlightPlaylists === promise) {
      inFlightPlaylists = null
    }
  })
  inFlightPlaylists = promise
  return promise
}

export const clearAllLibraryCaches = (): void => {
  invalidateLibraryListCache()
  invalidateRecommendationsCache()
  invalidatePlaylistsCache()
}
