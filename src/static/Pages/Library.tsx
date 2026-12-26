import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtom, useSetAtom, useAtomValue } from 'jotai'
import {
  libraryState,
  libraryScrollState,
  librarySortAtom,
  saveLibrarySort,
} from '../model/library'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import {
  libraryRefreshKeyAtom,
  settingModalOpenAtom,
} from '../model/settings'
import { getLibrary } from '../API'
import Songlist from '../Components/Songlist'
import { PlaylistEntry } from '../Components/PlaylistEntry'
import { RecommendationsHomeSection } from '../Components/RecommendationsHomeSection'
import { LibrarySortMenu } from '../Components/LibrarySortMenu'
import { Svg } from '../Components/Svg'
import { ROUTES } from '../consts'
import type { LibrarySort, Music } from '../../types/Music'
import {
  dedupeLibraryPageFetch,
  getLibraryBucketCache,
  removeMusicFromLibraryCache,
  setLibraryBucketCache,
} from '../utils/libraryCache'

const { Fragment, useCallback, useEffect, useRef, useState } = React

const Library = () => {
  const setPlaying = useSetAtom(playingState)
  const memScrollTop = useAtomValue(libraryScrollState)
  const { isWideScreen } = useAtomValue(globalData)
  const setLibraryScroll = useSetAtom(libraryScrollState)
  const [{ list, curPage, loadedPages, hasMore }, setLibraryState] = useAtom(libraryState)
  const [sort, setSort] = useAtom(librarySortAtom)
  const refreshKey = useAtomValue(libraryRefreshKeyAtom)
  const setSettingModalOpen = useSetAtom(settingModalOpenAtom)
  const [loading, setLoading] = useState(false)

  const navi = useNavigate()
  const activeKeyRef = useRef('')
  const reqIdRef = useRef(0)
  const loadingRef = useRef(false)
  const curPageRef = useRef<number | null>(curPage)
  const loadedPagesRef = useRef<number[]>(loadedPages)
  const listRef = useRef<Music[]>(list)

  curPageRef.current = curPage
  loadedPagesRef.current = loadedPages
  listRef.current = list

  const fetchPage = useCallback(async (
    page: number,
    targetSort: LibrarySort,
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

    const dedupeKey = `${targetRefreshKey}:${targetSort}:${page}`
    try {
      const data = await dedupeLibraryPageFetch(dedupeKey, async () => {
        const resp = await getLibrary(page, targetSort)
        if (resp?.status === 200 && Array.isArray(resp.data)) {
          return resp.data
        }
        return null
      })

      if (reqId !== reqIdRef.current) {
        return
      }
      if (activeKeyRef.current !== `${targetRefreshKey}:${targetSort}`) {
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

        setLibraryState({
          list: nextList,
          curPage: page,
          loadedPages: nextLoadedPages,
          hasMore: nextHasMore,
        })
        setLibraryBucketCache(targetSort, {
          list: nextList,
          curPage: page,
          loadedPages: nextLoadedPages,
          hasMore: nextHasMore,
          refreshKey: targetRefreshKey,
          fetchedAt: Date.now(),
        })
      } else if (page === 0 && !isBackground) {
        setLibraryState({
          list: [],
          curPage: null,
          loadedPages: [],
          hasMore: false,
        })
      }
    } catch (err) {
      if (reqId === reqIdRef.current) {
        console.warn('[Library] failed to fetch page:', page, err)
      }
    } finally {
      if (!isBackground && reqId === reqIdRef.current) {
        loadingRef.current = false
        setLoading(false)
      }
    }
  }, [setLibraryState])

  useEffect(() => {
    const nextActiveKey = `${refreshKey}:${sort}`
    activeKeyRef.current = nextActiveKey

    const cached = getLibraryBucketCache(sort, refreshKey)
    if (cached) {
      setLibraryState({
        list: cached.entry.list,
        curPage: cached.entry.curPage,
        loadedPages: cached.entry.loadedPages,
        hasMore: cached.entry.hasMore,
      })
      loadingRef.current = false
      setLoading(false)
      if (!cached.fresh) {
        void fetchPage(0, sort, refreshKey, { background: true })
      }
      return
    }

    void fetchPage(0, sort, refreshKey)
  }, [fetchPage, refreshKey, setLibraryState, sort])

  const handleSortChange = useCallback((nextSort: LibrarySort) => {
    saveLibrarySort(nextSort)
    setLibraryScroll(0)
    setSort(nextSort)
  }, [setLibraryScroll, setSort])

  const handleItemClick = (item: Music, i: number) => {
    setPlaying(_ => ({
      list,
      curIndex: i,
    }))
    if (!isWideScreen) {
      navi(ROUTES.PLAYING)
    }
  }

  const handleLoadMore = () => {
    if (!hasMore || loading) return
    const nextPage = typeof curPageRef.current === 'number' ? curPageRef.current + 1 : 0
    void fetchPage(nextPage, sort, refreshKey)
  }

  const handleDeleted = (music: Music) => {
    removeMusicFromLibraryCache(music.id)
    setLibraryState(state => ({
      ...state,
      list: state.list.filter(m => m.id !== music.id),
    }))
  }

  const handleGoArtistsPage = () => {
    navi(ROUTES.ARTISTS)
  }

  const handleOpenSettings = () => {
    setSettingModalOpen(true)
  }

  return (
    <Fragment>
      <div className="flex items-center justify-between h-[52px] px-4 bg-surface border-b border-border shrink-0">
        <div className="flex items-center gap-2">
          <h1 className="text-[20px] font-bold text-text m-0">曲库</h1>
          <LibrarySortMenu value={sort} onChange={handleSortChange} />
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="w-9 h-9 rounded-[var(--radius-pill)] border-none bg-transparent text-text-secondary inline-flex items-center justify-center cursor-pointer transition-colors duration-150 ease-[ease] hover:bg-surface-elevated hover:text-text"
            aria-label="打开设置"
            title="设置"
            onClick={handleOpenSettings}
          >
            <Svg src={require('../imgs/ic-menu.svg')} className="w-5 h-5" />
          </button>
        </div>
      </div>
      <Songlist
        startNode={(
          <Fragment>
            <li className="block w-full max-w-full min-w-0 shrink-0 h-auto p-0">
              <RecommendationsHomeSection />
            </li>
            <li className="block w-full shrink-0">
              <PlaylistEntry />
            </li>
            <li
              className="flex items-center justify-between py-3 px-4 cursor-pointer text-text transition-colors duration-150 ease-[ease] hover:bg-surface-elevated"
              onClick={handleGoArtistsPage}
            >
              <span className="text-[15px] font-medium">歌手</span>
              <span className="text-[18px] text-text-muted leading-none">›</span>
            </li>
            <li className="h-px shrink-0 w-[calc(100%-32px)] mt-1 mx-4 mb-2 bg-border self-center" />
          </Fragment>
        )}
        deleteSuccess={handleDeleted}
        onItemClick={handleItemClick}
        onReachEnd={handleLoadMore}
        onScroll={setLibraryScroll}
        list={list}
        hasMore={hasMore}
        initScrollTop={memScrollTop}
        showLoading={hasMore}
      />
    </Fragment>
  )
}

export default Library
