import * as React from 'react'
import * as style from './styles/Library.module.less'
import { useNavigate } from 'react-router-dom'
import { useSetAtom, useAtomValue } from 'jotai'
import { libraryState, libraryScrollState } from '../model/library'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import {
  libraryRefreshKeyAtom,
  scanStatusAtom,
  settingModalFocusLogsAtom,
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
  const scanStatus = useAtomValue(scanStatusAtom)
  const setSettingModalOpen = useSetAtom(settingModalOpenAtom)
  const setSettingModalFocusLogs = useSetAtom(settingModalFocusLogsAtom)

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

  const handleOpenSettings = (focusLogs = false) => {
    if (focusLogs) {
      setSettingModalFocusLogs(true)
    }
    setSettingModalOpen(true)
  }

  const isScanning = Boolean(scanStatus?.isScanning)

  return (
    <Fragment>
      <div className={style.topBar}>
        <h1 className={style.pageTitle}>曲库</h1>
        <div className={style.topActions}>
          {isScanning && scanStatus && (
            <button
              type="button"
              className={style.scanBadge}
              onClick={() => handleOpenSettings(true)}
            >
              <span className={style.scanDot} />
              <span>
                扫描中 {scanStatus.processed}/{scanStatus.queued || scanStatus.discovered}
              </span>
            </button>
          )}
          <button
            type="button"
            className={style.settingBtn}
            aria-label="打开设置"
            title="设置"
            onClick={() => handleOpenSettings(false)}
          >
            <Svg src={require('../imgs/ic-menu.svg')} className={style.settingIcon} />
          </button>
        </div>
      </div>
      <Songlist
        startNode={(
          <Fragment>
            <li className={style.homeBlock}>
              <RecommendationsHomeSection />
            </li>
            <li className={style.entryBlock}>
              <PlaylistEntry />
            </li>
            <li className={style.artistsEntry} onClick={handleGoArtistsPage}>
              <span className={style.artistsEntryText}>歌手</span>
              <span className={style.artistsEntryArrow}>›</span>
            </li>
            <li className={style.startNodeEndfix} />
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
