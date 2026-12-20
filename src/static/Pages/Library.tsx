import * as React from 'react'
import * as style from './styles/Library.module.less'
import { useNavigate } from 'react-router-dom'
import { useSetAtom, useAtomValue } from 'jotai'
import { libraryState, libraryScrollState } from '../model/library'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import { useLoadmore } from '../hooks/useLoadmore'
import { getLibrary, getScanStatus, scanLibrary, ScanStatus } from '../API'
import Songlist from '../Components/Songlist'
import { PlaylistEntry } from '../Components/PlaylistEntry'
import { toast } from '../Components/ModalBox/Toast'
import { ROUTES } from '../consts'

const { Fragment, useState, useEffect, useRef, useCallback } = React

const formatScanSummary = (status: ScanStatus) => {
  const parts = [`+${status.added}`]
  if (status.updated > 0) parts.push(`~${status.updated}`)
  parts.push(`skip ${status.skipped}`)
  if (status.pruned > 0) parts.push(`-${status.pruned}`)
  if (status.failed > 0) parts.push(`fail ${status.failed}`)
  if (typeof status.lastDurationMs === 'number') {
    parts.push(`${(status.lastDurationMs / 1000).toFixed(1)}s`)
  }
  return parts.join(' / ')
}

const Library = () => {
  const setPlaying = useSetAtom(playingState)
  const memScrollTop = useAtomValue(libraryScrollState)
  const { isWideScreen } = useAtomValue(globalData)
  const setLibraryScroll = useSetAtom(libraryScrollState)
  const setLibraryState = useSetAtom(libraryState)
  const [scanStatus, setScanStatus] = useState<ScanStatus | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const pollTimerRef = useRef<number | null>(null)
  const wasScanningRef = useRef(false)
  const mountedRef = useRef(true)

  const navi = useNavigate()

  const { list, loadNextPage, hasMore, loading } = useLoadmore({
    fetchData: getLibrary,
    listState: libraryState,
  }, String(refreshKey))

  const clearPollTimer = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const fetchScanStatus = useCallback(async () => {
    try {
      const resp = await getScanStatus()
      if (!mountedRef.current || !resp?.data) return
      const next = resp.data
      setScanStatus(next)
      if (next.isScanning) {
        wasScanningRef.current = true
      } else {
        clearPollTimer()
        if (wasScanningRef.current) {
          wasScanningRef.current = false
          toast({ text: `Scan done: ${formatScanSummary(next)}` })
          setRefreshKey(k => k + 1)
        }
      }
    } catch {
      // ignore transient polling failure
    }
  }, [clearPollTimer])

  const startPolling = useCallback(() => {
    clearPollTimer()
    pollTimerRef.current = window.setInterval(() => {
      void fetchScanStatus()
    }, 1000)
  }, [clearPollTimer, fetchScanStatus])

  useEffect(() => {
    mountedRef.current = true
    void getScanStatus().then(resp => {
      if (!mountedRef.current || !resp?.data) return
      setScanStatus(resp.data)
      if (resp.data.isScanning) {
        wasScanningRef.current = true
        startPolling()
      }
    }).catch(() => {})

    return () => {
      mountedRef.current = false
      clearPollTimer()
    }
  }, [clearPollTimer, startPolling])

  const handleScanClick = async () => {
    if (scanStatus?.isScanning) return
    wasScanningRef.current = true
    try {
      const resp = await scanLibrary()
      const nextStatus = resp?.data?.status as ScanStatus | undefined
      if (mountedRef.current && nextStatus) {
        setScanStatus(nextStatus)
      }
      startPolling()
      void fetchScanStatus()
    } catch {
      wasScanningRef.current = false
      toast({ text: 'scan failed' })
    }
  }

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

  const isScanning = Boolean(scanStatus?.isScanning)

  return (
    <Fragment>
      <div className={style.scanBar}>
        <button disabled={isScanning} onClick={handleScanClick}>
          {isScanning ? 'Scanning...' : 'Scan'}
        </button>
        {isScanning && scanStatus && (
          <span className={style.scanText}>
            {scanStatus.phase} | found {scanStatus.discovered} | {scanStatus.processed}/{scanStatus.queued} | skip {scanStatus.skipped}
          </span>
        )}
        {!isScanning && scanStatus?.lastFinishedAt && (
          <span className={style.scanText}>
            Last: {formatScanSummary(scanStatus)}
          </span>
        )}
      </div>
      <Songlist
        startNode={(
          <Fragment>
            <li>
              <PlaylistEntry />
            </li>
            <li onClick={handleGoArtistsPage}>
              <p style={{ marginLeft: 12 }}>Artists {`->`}</p>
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
