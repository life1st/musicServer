import * as React from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import { albumState, albumScrollState, albumPageState } from '../model/album'
import { globalData } from '../model/global'
import { albumRefreshKeyAtom } from '../model/settings'
import { getAlbums, searchAlbum } from '../API'
import { Album as IAlbum } from '../../types/Album'
import { useLoadmore } from '../hooks/useLoadmore'
import { useCalColumn } from '../hooks/useCalColumn'
import { Scroller } from '../Components/Scroller'
import Cover from '../Components/Cover'
import { SearchInput } from '../Components/SearchInput'
import { ROUTES } from '../consts'

const { useRef, useMemo, useEffect, useCallback, Fragment} = React

const { origin } = window.location
type ILocState = {
  q: string
} | null
const Album = (props: IAlbum & {
  width?: number
}) => {
  const { name, albumId, width } = props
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
        src={`${origin}/file/album_cover/${albumId}`} 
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

  const fetchData = useCallback((pageNum: number) => {
    if (searchText) {
      return searchAlbum(searchText, pageNum)
    } else {
      return getAlbums(pageNum)
    }
  }, [searchText])

  const loadDep = `${searchText}::${albumRefreshKey}`
  const { list, loadNextPage, hasMore, loading, curPage } = useLoadmore({fetchData, listState: albumState}, loadDep)

  const containerRef = useRef<HTMLElement>(null)
  const location = useLocation()
  useEffect(() => {
    const state = location.state as ILocState
    const notRefresh = list.length > 0
    if (state?.q && notRefresh) {
      handleSearch(state.q)
    }
  }, [location])

  const handleSearch = async (val: string) => {
    setAlbumPageState(state => ({
      ...state,
      searchText: val
    }))
  }
  const handleClearSearch = async () => {
    handleSearch('')
  }
  const handleReachEnd = () => {
    if (!loading && hasMore) {
      loadNextPage((curPage || 0) + 1, { deps: [loadDep] })
    }
  }
  const BASE_WIDTH = isWideScreen ? 160 : 116
  const MIN_COLUMN = 3
  const { columnWidth, isDomReady } = useCalColumn({
    baseWidth: BASE_WIDTH,
    minColumn: MIN_COLUMN,
    containerRef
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
          <li key={album.albumId} className="flex-none self-stretch overflow-hidden" style={{width: columnWidth}}>
            <Album {...album} width={columnWidth} />
          </li>
        )) : null }
      </Scroller>
    </Fragment>
  )
}

export default Albums
