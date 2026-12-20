import * as React from 'react'
import * as style from './styles/Library.module.less'
import { useNavigate } from 'react-router-dom'
import { useSetAtom, useAtomValue } from 'jotai'
import { libraryState, libraryScrollState } from '../model/library'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import { useLoadmore } from '../hooks/useLoadmore'
import {
  getLibrary,
  scanLibrary,
  SCAN_EVENTS_URL,
  ScanLogEntry,
  ScanSnapshot,
  ScanStatus,
} from '../API'
import Songlist from '../Components/Songlist'
import { PlaylistEntry } from '../Components/PlaylistEntry'
import { RecommendationsHomeSection } from '../Components/RecommendationsHomeSection'
import { toast } from '../Components/ModalBox/Toast'
import { ROUTES } from '../consts'

const { Fragment, useState, useEffect, useRef, useCallback } = React

const MAX_CLIENT_LOGS = 500
const LOGS_OPEN_STORAGE_KEY = 'musicServer_scanLogsOpen'

type SseState = 'connecting' | 'connected' | 'reconnecting'

const readLogsOpenPref = (): boolean => {
  try {
    return window.sessionStorage.getItem(LOGS_OPEN_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

const writeLogsOpenPref = (open: boolean) => {
  try {
    window.sessionStorage.setItem(LOGS_OPEN_STORAGE_KEY, open ? '1' : '0')
  } catch {
    // ignore storage errors
  }
}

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

const formatLogTime = (ts: number) => {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

const appendLogsDeduped = (prev: ScanLogEntry[], incoming: ScanLogEntry[]): ScanLogEntry[] => {
  if (incoming.length === 0) return prev
  const seen = new Set(prev.map(item => item.id))
  const next = prev.slice()
  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id)
      next.push(item)
    }
  }
  if (next.length > MAX_CLIENT_LOGS) {
    return next.slice(next.length - MAX_CLIENT_LOGS)
  }
  return next
}

const SSE_STATE_LABEL: Record<SseState, string> = {
  connecting: '连接中',
  connected: 'SSE',
  reconnecting: '重连中',
}

const Library = () => {
  const setPlaying = useSetAtom(playingState)
  const memScrollTop = useAtomValue(libraryScrollState)
  const { isWideScreen } = useAtomValue(globalData)
  const setLibraryScroll = useSetAtom(libraryScrollState)
  const setLibraryState = useSetAtom(libraryState)
  const [scanStatus, setScanStatus] = useState<ScanStatus | null>(null)
  const [logs, setLogs] = useState<ScanLogEntry[]>([])
  const [logsOpen, setLogsOpen] = useState<boolean>(() => readLogsOpenPref())
  const [pruneMissing, setPruneMissing] = useState(false)
  const [sseState, setSseState] = useState<SseState>('connecting')
  const [refreshKey, setRefreshKey] = useState(0)

  const eventSourceRef = useRef<EventSource | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const lastLogIdRef = useRef(0)
  const lastScanIdRef = useRef<string | null>(null)
  const wasScanningRef = useRef(false)
  const mountedRef = useRef(true)
  const logBoxRef = useRef<HTMLDivElement | null>(null)

  const navi = useNavigate()

  const { list, loadNextPage, hasMore, loading } = useLoadmore({
    fetchData: getLibrary,
    listState: libraryState,
  }, String(refreshKey))

  const updateLogsOpen = useCallback((open: boolean) => {
    setLogsOpen(open)
    writeLogsOpenPref(open)
  }, [])

  const finishScanIfNeeded = useCallback((nextStatus: ScanStatus) => {
    if (wasScanningRef.current) {
      wasScanningRef.current = false
      toast({ text: `Scan done: ${formatScanSummary(nextStatus)}` })
      setRefreshKey(k => k + 1)
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true

    const clearReconnectTimer = () => {
      if (reconnectTimerRef.current !== null) {
        window.clearTimeout(reconnectTimerRef.current)
        reconnectTimerRef.current = null
      }
    }

    const connect = (isReconnect: boolean) => {
      if (!mountedRef.current) return
      clearReconnectTimer()
      if (eventSourceRef.current) {
        eventSourceRef.current.close()
        eventSourceRef.current = null
      }

      const params = new URLSearchParams()
      if (isReconnect && lastLogIdRef.current > 0) {
        params.set('afterId', String(lastLogIdRef.current))
      }
      if (isReconnect && lastScanIdRef.current) {
        params.set('scanId', lastScanIdRef.current)
      }
      const url = params.toString() ? `${SCAN_EVENTS_URL}?${params.toString()}` : SCAN_EVENTS_URL

      setSseState(isReconnect ? 'reconnecting' : 'connecting')
      const es = new EventSource(url)
      eventSourceRef.current = es

      es.addEventListener('snapshot', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const snapshot = JSON.parse(ev.data) as ScanSnapshot
          setSseState('connected')
          setScanStatus(snapshot.status)

          if (snapshot.latestLogId > lastLogIdRef.current) {
            lastLogIdRef.current = snapshot.latestLogId
          }
          for (const item of snapshot.logs) {
            if (item.id > lastLogIdRef.current) {
              lastLogIdRef.current = item.id
            }
          }
          if (snapshot.status?.scanId) {
            lastScanIdRef.current = snapshot.status.scanId
          }

          if (snapshot.reset) {
            setLogs(snapshot.logs.slice(-MAX_CLIENT_LOGS))
          } else {
            setLogs(prev => appendLogsDeduped(prev, snapshot.logs))
          }

          if (snapshot.status?.isScanning) {
            wasScanningRef.current = true
            updateLogsOpen(true)
          } else if (snapshot.status) {
            finishScanIfNeeded(snapshot.status)
          }
        } catch {
          // ignore malformed snapshot
        }
      })

      es.addEventListener('status', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const next = JSON.parse(ev.data) as ScanStatus
          setScanStatus(next)
          if (next.isScanning) {
            if (next.scanId && next.scanId !== lastScanIdRef.current) {
              lastScanIdRef.current = next.scanId
              setLogs([])
            }
            wasScanningRef.current = true
            updateLogsOpen(true)
          }
        } catch {
          // ignore malformed status
        }
      })

      es.addEventListener('log', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const entry = JSON.parse(ev.data) as ScanLogEntry
          if (entry.id > lastLogIdRef.current) {
            lastLogIdRef.current = entry.id
          }
          if (entry.scanId && entry.scanId !== 'system' && entry.scanId !== lastScanIdRef.current) {
            lastScanIdRef.current = entry.scanId
            setLogs([entry])
            return
          }
          setLogs(prev => appendLogsDeduped(prev, [entry]))
        } catch {
          // ignore malformed log entry
        }
      })

      es.addEventListener('done', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const next = JSON.parse(ev.data) as ScanStatus
          setScanStatus(next)
          finishScanIfNeeded(next)
        } catch {
          // ignore malformed done payload
        }
      })

      es.onerror = () => {
        if (!mountedRef.current) return
        setSseState('reconnecting')
        if (es.readyState === EventSource.CLOSED) {
          es.close()
          if (eventSourceRef.current === es) {
            eventSourceRef.current = null
          }
          clearReconnectTimer()
          reconnectTimerRef.current = window.setTimeout(() => {
            connect(true)
          }, 3000)
        }
      }
    }

    connect(false)

    return () => {
      mountedRef.current = false
      clearReconnectTimer()
      if (eventSourceRef.current) {
        eventSourceRef.current.close()
        eventSourceRef.current = null
      }
    }
  }, [finishScanIfNeeded, updateLogsOpen])

  useEffect(() => {
    if (!logsOpen) return
    const el = logBoxRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    if (nearBottom) {
      el.scrollTop = el.scrollHeight
    }
  }, [logs, logsOpen])

  const handleScanClick = async () => {
    if (scanStatus?.isScanning) return
    wasScanningRef.current = true
    updateLogsOpen(true)
    try {
      const resp = await scanLibrary({ pruneMissing })
      const nextStatus = resp?.data?.status as ScanStatus | undefined
      if (mountedRef.current && nextStatus) {
        if (nextStatus.scanId && nextStatus.scanId !== lastScanIdRef.current) {
          lastScanIdRef.current = nextStatus.scanId
          setLogs([])
        }
        setScanStatus(nextStatus)
      }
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
  const logLevelClass = (level: ScanLogEntry['level']) => {
    if (level === 'error') return style.logError
    if (level === 'warn') return style.logWarn
    return style.logInfo
  }

  return (
    <Fragment>
      <div className={style.scanBar}>
        <button disabled={isScanning} onClick={handleScanClick}>
          {isScanning ? 'Scanning...' : 'Scan'}
        </button>
        <label className={style.scanOption}>
          <input
            type="checkbox"
            checked={pruneMissing}
            disabled={isScanning}
            onChange={e => setPruneMissing(e.target.checked)}
          />
          <span>清理失效曲目</span>
        </label>
        <button type="button" onClick={() => updateLogsOpen(!logsOpen)}>
          Logs ({logs.length})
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
      {logsOpen && (
        <div className={style.logContainer}>
          <div className={style.logHeader}>
            <span className={sseState === 'connected' ? style.sseConnected : style.sseReconnecting}>
              {SSE_STATE_LABEL[sseState]}
            </span>
            <span className={style.logCount}>{logs.length} lines</span>
          </div>
          <div className={style.logPanel} ref={logBoxRef}>
            {logs.length === 0 ? (
              <div className={style.logEmpty}>暂无扫描日志</div>
            ) : (
              logs.map(entry => (
                <div key={entry.id} className={`${style.logLine} ${logLevelClass(entry.level)}`}>
                  <span className={style.logMeta}>[{formatLogTime(entry.ts)}] [{entry.phase}]</span>{' '}
                  <span>{entry.message}</span>
                  {entry.path && <span className={style.logPath}> ({entry.path})</span>}
                </div>
              ))
            )}
          </div>
        </div>
      )}
      <Songlist
        startNode={(
          <Fragment>
            <li style={{ display: 'block', width: '100%', maxWidth: '100%', minWidth: 0, flexShrink: 0, height: 'auto', padding: 0 }}>
              <RecommendationsHomeSection />
            </li>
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
