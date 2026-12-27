import * as React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import {
  albumState,
  albumScrollState,
  albumPageState,
} from '../model/album'
import { librarySortAtom, saveLibrarySort } from '../model/library'
import { globalData } from '../model/global'
import { albumRefreshKeyAtom } from '../model/settings'
import { buildAlbumCoverSrc, getAlbums, searchAlbum } from '../API'
import type { Album as IAlbum, AlbumSort } from '../../types/Album'
import { useCalColumn } from '../hooks/useCalColumn'
import { Scroller } from '../Components/Scroller'
import Cover from '../Components/Cover'
import { SearchInput } from '../Components/SearchInput'
import { ALBUM_SORT_OPTIONS, LibrarySortMenu } from '../Components/LibrarySortMenu'
import { ROUTES } from '../consts'
import {
  dedupeAlbumPageFetch,
  getAlbumBucketCache,
  setAlbumBucketCache,
} from '../utils/albumCache'

const { useRef, useMemo, useEffect, useCallback, useState, Fragment } = React

const { origin } = window.location
type ILocState = {
  q: string
} | null

const Album = (props: IAlbum & {
  width?: number
}) => {
  const { name, albumId, coverId, coverFetchedAt, width } = props
  const naviTo = useNavigate()
  const handleLClick = () => {
    naviTo(ROUTES.ALBUM_DETAIL.replace(':albumId', albumId))
  }
  const styles = useMemo(() => {
    const cardMarginAndPaddingWidth = 12 * 2 + 4 * 2
    if (!width) {
      return { container: {}, cover: {} }
    }
    const contentWidth = width - cardMarginAndPaddingWidth
    return {
      container: {
        width: contentWidth,
      },
      cover: {
        width: contentWidth,
        height: contentWidth,
      },
    }
  }, [width])

  return (
    <div
      className="w-28 m-2 p-2 rounded-[var(--radius-md)] shrink-0 bg-surface border border-border flex flex-col items-center overflow-hidden cursor-pointer transition-[transform,border-color,box-shadow] duration-160 ease-[ease] hover:-translate-y-0.5 hover:border-accent hover:shadow-[var(--shadow-sm)]"
      title={name}
      style={styles.container}
    >
      <Cover
        style={styles.cover}
        src={buildAlbumCoverSrc({ albumId, coverId, coverFetchedAt }, origin)}
        className="w-full aspect-square rounded-[var(--radius-sm)] object-cover bg-surface-elevated mb-2"
        onClick={handleLClick}
        disablePreview={true}
      />
      <p className="text-[13px] font-medium leading-[1.35] text-text text-center whitespace-nowrap overflow-hidden text-ellipsis w-full">
        {name}
      </p>
    </div>
  )
}

const Albums = () => {
  const memScrollTop = useAtomValue(albumScrollState)
  const setAlbumScroll = useSetAtom(albumScrollState)
  const { searchText } = useAtomValue(albumPageState)
  const { isWideScreen } = useAtomValue(globalData)
  const albumRefreshKey = useAtomValue(albumRefreshKeyAtom)
  const setAlbumPageState = useSetAtom(albumPageState)
  const [{ list, curPage, loadedPages, hasMore }, setAlbumState] = useAtom(albumState)
  const [sort, setSort] = useAtom(librarySortAtom)
  const [loading, setLoading] = useState(false)

  const activeKeyRef = useRef('')
  const reqIdRef = useRef(0)
  const loadingRef = useRef(false)
  const curPageRef = useRef<number | null>(curPage)
  const loadedPagesRef = useRef<number[]>(loadedPages)
  const listRef = useRef<IAlbum[]>(list)

  curPageRef.current = curPage
  loadedPagesRef.current = loadedPages
  listRef.current = list

  const fetchPage = useCallback(async (
    page: number,
    targetSearch: string,
    targetSort: AlbumSort,
    targetRefreshKey: number,
    options?: { background?: boolean },
  ) => {
    const isBackground = Boolean(options?.background)
    if (!isBackground && page > 0) {
      if (loadingRef.current || loadedPagesRef.current.includes(page)) {
        return
      }
    }

    const reqId = ++reqIdRef.current
    if (!isBackground) {
      loadingRef.current = true
      setLoading(true)
    }

    const activeKey = `${targetSearch}::${targetRefreshKey}::${targetSort}`
    const dedupeKey = `${activeKey}::${page}`
    try {
      const data = await dedupeAlbumPageFetch(dedupeKey, async () => {
        const resp = targetSearch
          ? await searchAlbum(targetSearch, page, targetSort)
          : await getAlbums(page, targetSort)
        if (resp?.status === 200 && Array.isArray(resp.data)) {
          return resp.data
        }
        return null
      })

      if (reqId !== reqIdRef.current || activeKeyRef.current !== activeKey) {
        return
      }

      if (Array.isArray(data)) {
        const prevList = page === 0 ? [] : listRef.current
        const prevLoadedPages = page === 0 ? [] : loadedPagesRef.current
        const nextLoadedPages = prevLoadedPages.includes(page)
          ? prevLoadedPages
          : prevLoadedPages.concat(page)
        const nextList = page === 0 ? data : prevList.concat(data)
        const nextHasMore = data.length > 0

        setAlbumState({
          list: nextList,
          curPage: page,
          loadedPages: nextLoadedPages,
          hasMore: nextHasMore,
        })

        if (!targetSearch) {
          setAlbumBucketCache(targetSort, {
            list: nextList,
            curPage: page,
            loadedPages: nextLoadedPages,
            hasMore: nextHasMore,
            refreshKey: targetRefreshKey,
            fetchedAt: Date.now(),
          })
        }
      } else if (page === 0 && !isBackground) {
        setAlbumState({
          list: [],
          curPage: null,
          loadedPages: [],
          hasMore: false,
        })
      }
    } catch (err) {
      if (reqId === reqIdRef.current) {
        console.warn('[Albums] failed to fetch page:', page, err)
      }
    } finally {
      if (!isBackground && reqId === reqIdRef.current) {
        loadingRef.current = false
        setLoading(false)
      }
    }
  }, [setAlbumState])

  useEffect(() => {
    const nextActiveKey = `${searchText}::${albumRefreshKey}::${sort}`
    activeKeyRef.current = nextActiveKey

    if (!searchText) {
      const cached = getAlbumBucketCache(sort, albumRefreshKey)
      if (cached) {
        setAlbumState({
          list: cached.entry.list,
          curPage: cached.entry.curPage,
          loadedPages: cached.entry.loadedPages,
          hasMore: cached.entry.hasMore,
        })
        loadingRef.current = false
        setLoading(false)
        if (!cached.fresh) {
          void fetchPage(0, '', sort, albumRefreshKey, { background: true })
        }
        return
      }
    }

    void fetchPage(0, searchText, sort, albumRefreshKey)
  }, [albumRefreshKey, fetchPage, searchText, setAlbumState, sort])

  const containerRef = useRef<HTMLElement>(null)
  const location = useLocation()

  const handleSearch = useCallback((val: string) => {
    setAlbumScroll(0)
    setAlbumPageState(state => ({
      ...state,
      searchText: val,
    }))
  }, [setAlbumPageState, setAlbumScroll])

  useEffect(() => {
    const state = location.state as ILocState
    const notRefresh = list.length > 0
    if (state?.q && notRefresh) {
      handleSearch(state.q)
    }
  }, [location, handleSearch, list.length])

  const handleClearSearch = useCallback(() => {
    handleSearch('')
  }, [handleSearch])

  const handleSortChange = useCallback((nextSort: AlbumSort) => {
    saveLibrarySort(nextSort)
    setAlbumScroll(0)
    setSort(nextSort)
  }, [setAlbumScroll, setSort])

  const handleReachEnd = () => {
    if (!loading && hasMore) {
      const nextPage = typeof curPageRef.current === 'number' ? curPageRef.current + 1 : 0
      void fetchPage(nextPage, searchText, sort, albumRefreshKey)
    }
  }

  const BASE_WIDTH = isWideScreen ? 160 : 116
  const MIN_COLUMN = 3
  const { columnWidth, isDomReady } = useCalColumn({
    baseWidth: BASE_WIDTH,
    minColumn: MIN_COLUMN,
    containerRef,
  })

  const uniqueAlbums = useMemo(() => {
    const seen = new Set<string>()
    const result: IAlbum[] = []
    for (const album of list) {
      if (!seen.has(album.albumId)) {
        seen.add(album.albumId)
        result.push(album)
      }
    }
    return result
  }, [list])

  return (
    <Fragment>
      <SearchInput
        initText={searchText}
        autoFocus={false}
        placeholder="搜索专辑..."
        onSearch={handleSearch}
        onClear={handleClearSearch}
        rightNode={(
          <LibrarySortMenu
            value={sort}
            options={ALBUM_SORT_OPTIONS}
            align="right"
            onChange={handleSortChange}
          />
        )}
      />
      <Scroller
        onScroll={setAlbumScroll}
        onReachEnd={handleReachEnd}
        initScrollTop={memScrollTop}
        className="flex flex-wrap justify-start items-stretch w-full p-2 box-border overflow-y-auto"
        hasMore={hasMore}
        showLoading={hasMore}
        ref={containerRef}
      >
        { isDomReady ? uniqueAlbums.map(album => (
          <li key={album.albumId} className="flex-none self-stretch overflow-hidden" style={{ width: columnWidth }}>
            <Album {...album} width={columnWidth} />
          </li>
        )) : null }
      </Scroller>
    </Fragment>
  )
}

export default Albums
