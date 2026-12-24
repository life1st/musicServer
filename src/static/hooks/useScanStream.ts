import { useCallback, useEffect, useRef } from 'react'
import { useSetAtom, useStore } from 'jotai'
import {
  SCAN_EVENTS_URL,
  type ScanLogEntry,
  type ScanSnapshot,
  type ScanStatus,
} from '../API'
import {
  libraryRefreshKeyAtom,
  scanLogsAtom,
  scanModeAtom,
  scanSseStateAtom,
  scanStatusAtom,
  type ScanMode,
} from '../model/settings'
import { toast } from '../Components/ModalBox/Toast'

const MAX_CLIENT_LOGS = 500
const RECONNECT_DELAY_MS = 2500

const SCAN_MODE_LABEL: Record<ScanMode, string> = {
  scan: '曲库扫描完成',
  sync: '完整同步完成',
  prune: '无效数据清理完成',
}

export const formatScanSummary = (status: ScanStatus): string => {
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

const appendLogsDeduped = (prev: ScanLogEntry[], incoming: ScanLogEntry[]): ScanLogEntry[] => {
  if (incoming.length === 0) return prev
  const seen = new Set(prev.map((item) => item.id))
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

/**
 * 全局唯一 SSE 扫描状态流 Hook，应仅在应用根组件挂载一次。
 * 负责连接、重连续传（afterId/scanId + Last-Event-ID）、日志去重以及扫描完成检测。
 */
export const useScanStream = () => {
  const store = useStore()
  const setScanStatus = useSetAtom(scanStatusAtom)
  const setLogs = useSetAtom(scanLogsAtom)
  const setSseState = useSetAtom(scanSseStateAtom)
  const setScanMode = useSetAtom(scanModeAtom)
  const setLibraryRefreshKey = useSetAtom(libraryRefreshKeyAtom)

  const eventSourceRef = useRef<EventSource | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const lastLogIdRef = useRef(0)
  const lastScanIdRef = useRef<string | null>(null)
  const wasScanningRef = useRef(false)
  const mountedRef = useRef(true)

  const finishScanIfNeeded = useCallback(
    (nextStatus: ScanStatus) => {
      if (wasScanningRef.current) {
        wasScanningRef.current = false
        const mode = store.get(scanModeAtom)
        const label = SCAN_MODE_LABEL[mode] ?? SCAN_MODE_LABEL.scan
        setScanMode('scan')
        toast({ text: `${label}：${formatScanSummary(nextStatus)}` })
        setLibraryRefreshKey((k) => k + 1)
      }
    },
    [setLibraryRefreshKey, setScanMode, store]
  )

  // 当 HTTP 响应先于 SSE 写入 isScanning=true 时同步标记，避免重连后漏掉完成提示
  useEffect(() => {
    const syncScanningFlag = () => {
      if (store.get(scanStatusAtom)?.isScanning) {
        wasScanningRef.current = true
      }
    }
    syncScanningFlag()
    return store.sub(scanStatusAtom, syncScanningFlag)
  }, [store])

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
          } else if (snapshot.logs.length > 0) {
            setLogs((prev) => appendLogsDeduped(prev, snapshot.logs))
          }

          if (snapshot.status?.isScanning) {
            wasScanningRef.current = true
          } else if (snapshot.status) {
            finishScanIfNeeded(snapshot.status)
          }
        } catch {
          // ignore malformed SSE payload
        }
      })

      const handleStatusEvent = (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const status = JSON.parse(ev.data) as ScanStatus
          setSseState('connected')
          setScanStatus(status)
          if (status.scanId && status.scanId !== lastScanIdRef.current) {
            lastScanIdRef.current = status.scanId
            setLogs([])
            lastLogIdRef.current = 0
          }
          if (status.isScanning) {
            wasScanningRef.current = true
          } else {
            finishScanIfNeeded(status)
          }
        } catch {
          // ignore
        }
      }

      es.addEventListener('status', handleStatusEvent)
      es.addEventListener('done', handleStatusEvent)

      es.addEventListener('log', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const entry = JSON.parse(ev.data) as ScanLogEntry
          setSseState('connected')
          if (entry.id > lastLogIdRef.current) {
            lastLogIdRef.current = entry.id
          }
          setLogs((prev) => appendLogsDeduped(prev, [entry]))
        } catch {
          // ignore
        }
      })

      es.onerror = () => {
        if (!mountedRef.current) return
        es.close()
        if (eventSourceRef.current === es) {
          eventSourceRef.current = null
        }
        setSseState('reconnecting')
        clearReconnectTimer()
        reconnectTimerRef.current = window.setTimeout(() => {
          reconnectTimerRef.current = null
          connect(true)
        }, RECONNECT_DELAY_MS)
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
  }, [finishScanIfNeeded, setLogs, setScanStatus, setSseState])
}
