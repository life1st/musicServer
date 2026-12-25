import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useSetAtom, useAtomValue } from 'jotai'
import { libraryState, libraryScrollState } from '../model/library'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import {
  libraryRefreshKeyAtom,
  settingModalOpenAtom,
} from '../model/settings'
import { useLoadmore } from '../hooks/useLoadmore'
import { getLibrary } from '../API'
import Songlist from '../Components/Songlist'
import { PlaylistEntry } from '../Components/PlaylistEntry'
import { RecommendationsHomeSection } from '../Components/RecommendationsHomeSection'
import { Svg } from '../Components/Svg'
import { ROUTES } from '../consts'

const { Fragment } = React

const Library = () => {
  const setPlaying = useSetAtom(playingState)
  const memScrollTop = useAtomValue(libraryScrollState)
  const { isWideScreen } = useAtomValue(globalData)
  const setLibraryScroll = useSetAtom(libraryScrollState)
  const setLibraryState = useSetAtom(libraryState)
  const refreshKey = useAtomValue(libraryRefreshKeyAtom)
  const setSettingModalOpen = useSetAtom(settingModalOpenAtom)

  const navi = useNavigate()

  const { list, loadNextPage, hasMore, loading } = useLoadmore({
    fetchData: getLibrary,
    listState: libraryState,
  }, String(refreshKey))

  const handleItemClick = (item, i) => {
    setPlaying(_ => ({
      list,
      curIndex: i,
    }))
    if (!isWideScreen) {
      navi(ROUTES.PLAYING)
    }
  }

  const handleLoadMore = () => {
    if (hasMore && !loading) {
      loadNextPage()
    }
  }

  const handleDeleted = (music) => {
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
        <h1 className="text-[20px] font-bold text-text m-0">曲库</h1>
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
