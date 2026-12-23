import * as React from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import cls from 'classnames'
import { useAtom, useSetAtom } from 'jotai'
import * as style from './SettingModal.module.less'
import { ROUTES } from '../../consts'
import {
  SCAN_EVENTS_URL,
  scanAlbumsFromMusic,
  scanLibrary,
  type ScanLogEntry,
  type ScanSnapshot,
  type ScanStatus,
} from '../../API'
import {
  dynamicCoverAccentAtom,
  libraryRefreshKeyAtom,
  losslessTranscodeAtom,
  pruneMissingAtom,
  scanLogsAtom,
  scanSseStateAtom,
  scanStatusAtom,
  settingModalFocusLogsAtom,
  settingModalOpenAtom,
  themeModeAtom,
  type SseState,
} from '../../model/settings'
import {
  applyThemeMode,
  saveDynamicCoverAccent,
  saveLosslessTranscode,
  type ThemeMode,
} from '../../utils/darkmodeHelper'
import { toast } from '../ModalBox/Toast'

const { useCallback, useEffect, useRef, useState } = React

const MAX_CLIENT_LOGS = 500
const USER_ID_KEY = 'music_server_user_id'

const SSE_STATE_LABEL: Record<SseState, string> = {
  connecting: '连接中',
  connected: 'SSE 已连接',
  reconnecting: '重连中',
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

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

const formatLogTime = (ts: number) => {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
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

const readStorage = (key: string): string => {
  try {
    return window.localStorage?.getItem(key) || ''
  } catch {
    return ''
  }
}

const writeStorage = (key: string, value: string): void => {
  try {
    if (value.trim()) {
      window.localStorage?.setItem(key, value.trim())
    } else {
      window.localStorage?.removeItem(key)
    }
  } catch {
    // ignore storage errors
  }
}

export const SettingModal: React.FC = () => {
  const navi = useNavigate()
  const [open, setOpen] = useAtom(settingModalOpenAtom)
  const [focusLogs, setFocusLogs] = useAtom(settingModalFocusLogsAtom)
  const [themeMode, setThemeMode] = useAtom(themeModeAtom)
  const [dynamicCoverAccent, setDynamicCoverAccent] = useAtom(dynamicCoverAccentAtom)
  const [losslessTranscode, setLosslessTranscode] = useAtom(losslessTranscodeAtom)
  const [scanStatus, setScanStatus] = useAtom(scanStatusAtom)
  const [logs, setLogs] = useAtom(scanLogsAtom)
  const [sseState, setSseState] = useAtom(scanSseStateAtom)
  const [pruneMissing, setPruneMissing] = useAtom(pruneMissingAtom)
  const setLibraryRefreshKey = useSetAtom(libraryRefreshKeyAtom)

  const [logsOpen, setLogsOpen] = useState(false)
  const [albumScanning, setAlbumScanning] = useState(false)
  const [artistScanning, setArtistScanning] = useState(false)
  const [userId, setUserId] = useState(() => readStorage(USER_ID_KEY))

  const eventSourceRef = useRef<EventSource | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const lastLogIdRef = useRef(0)
  const lastScanIdRef = useRef<string | null>(null)
  const wasScanningRef = useRef(false)
  const scanModeRef = useRef<'scan' | 'prune'>('scan')
  const mountedRef = useRef(true)
  const logBoxRef = useRef<HTMLDivElement | null>(null)

  const finishScanIfNeeded = useCallback(
    (nextStatus: ScanStatus) => {
      if (wasScanningRef.current) {
        wasScanningRef.current = false
        const label = scanModeRef.current === 'prune' ? '无效数据清理完成' : '曲库扫描完成'
        scanModeRef.current = 'scan'
        toast({ text: `${label}：${formatScanSummary(nextStatus)}` })
        setLibraryRefreshKey((k) => k + 1)
      }
    },
    [setLibraryRefreshKey]
  )

  // 全局唯一 SSE 连接，确保在任何页面触发扫描或查看日志都可实时同步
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
        }, 2500)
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

  useEffect(() => {
    if (!open) return
    setUserId(readStorage(USER_ID_KEY))
    if (focusLogs) {
      setLogsOpen(true)
      setFocusLogs(false)
    }
  }, [open, focusLogs, setFocusLogs])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, setOpen])

  useEffect(() => {
    if (!open || !logsOpen) return
    const el = logBoxRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 60
    if (nearBottom) {
      el.scrollTop = el.scrollHeight
    }
  }, [logs, logsOpen, open])

  const handleThemeChange = (mode: ThemeMode) => {
    setThemeMode(mode)
    applyThemeMode(mode)
  }

  const handleToggleDynamicAccent = () => {
    const next = !dynamicCoverAccent
    setDynamicCoverAccent(next)
    saveDynamicCoverAccent(next)
  }

  const handleToggleLosslessTranscode = () => {
    const next = !losslessTranscode
    setLosslessTranscode(next)
    saveLosslessTranscode(next)
  }

  const applyHttpScanStatus = (nextStatus: ScanStatus | undefined) => {
    if (!mountedRef.current || !nextStatus) return
    setScanStatus((prev) => {
      if (
        prev &&
        !prev.isScanning &&
        nextStatus.isScanning &&
        prev.scanId &&
        prev.scanId === nextStatus.scanId
      ) {
        return prev
      }
      return nextStatus
    })
    if (nextStatus.scanId && nextStatus.scanId !== lastScanIdRef.current) {
      lastScanIdRef.current = nextStatus.scanId
      setLogs([])
    }
    if (!nextStatus.isScanning) {
      finishScanIfNeeded(nextStatus)
    }
  }

  const handleScanLibrary = async () => {
    if (scanStatus?.isScanning) return
    scanModeRef.current = 'scan'
    wasScanningRef.current = true
    setLogsOpen(true)
    try {
      const resp = await scanLibrary({ pruneMissing })
      applyHttpScanStatus(resp?.data?.status as ScanStatus | undefined)
    } catch {
      wasScanningRef.current = false
      toast({ text: '曲库扫描启动失败' })
    }
  }

  const handlePruneLibrary = async () => {
    if (scanStatus?.isScanning) return
    scanModeRef.current = 'prune'
    wasScanningRef.current = true
    setLogsOpen(true)
    try {
      const resp = await scanLibrary({ pruneOnly: true, pruneMissing: true, checkModified: false })
      applyHttpScanStatus(resp?.data?.status as ScanStatus | undefined)
    } catch {
      wasScanningRef.current = false
      scanModeRef.current = 'scan'
      toast({ text: '清理无效数据启动失败' })
    }
  }

  const handleScanAlbums = async () => {
    if (albumScanning) return
    setAlbumScanning(true)
    try {
      await scanAlbumsFromMusic()
      toast({ text: '专辑索引重建完成' })
    } catch {
      toast({ text: '专辑索引重建失败' })
    } finally {
      setAlbumScanning(false)
    }
  }

  const handleScanArtists = async () => {
    if (artistScanning) return
    setArtistScanning(true)
    try {
      const resp = await axios.post('/api/artists/scan')
      const total = resp.data?.total ?? 0
      const queued = resp.data?.queuedCovers ?? 0
      toast({ text: `歌手重建完成（${total} 位，后台刮削 ${queued} 个头像）` })
    } catch {
      toast({ text: '歌手重建失败' })
    } finally {
      setArtistScanning(false)
    }
  }

  const handleSaveIdentity = () => {
    writeStorage(USER_ID_KEY, userId)
    toast({ text: '用户标识已保存' })
  }

  const handleOpenSemantics = () => {
    setOpen(false)
    navi(ROUTES.SEMANTICS_MAINTENANCE)
  }

  if (!open || typeof document === 'undefined') {
    return null
  }

  const isScanning = Boolean(scanStatus?.isScanning)
  const logLevelClass = (level: ScanLogEntry['level']) => {
    if (level === 'error') return style.logError
    if (level === 'warn') return style.logWarn
    return style.logInfo
  }

  return createPortal(
    <div
      className={style.overlay}
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setOpen(false)
        }
      }}
    >
      <div className={style.modal}>
        <div className={style.header}>
          <h2 className={style.title}>设置</h2>
          <button
            type="button"
            className={style.closeBtn}
            aria-label="关闭设置"
            onClick={() => setOpen(false)}
          >
            ✕
          </button>
        </div>

        <div className={style.body}>
          <section className={style.section}>
            <div className={style.sectionTitle}>外观</div>
            <div className={style.card}>
              <div className={style.rowColumn}>
                <div className={style.rowInfo}>
                  <span className={style.rowLabel}>主题模式</span>
                  <span className={style.rowDesc}>默认跟随系统，无法检测时回退浅色</span>
                </div>
                <div className={style.segmented} role="radiogroup" aria-label="主题模式">
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={themeMode === opt.value}
                      className={cls(
                        style.segmentBtn,
                        themeMode === opt.value && style.segmentBtnActive
                      )}
                      onClick={() => handleThemeChange(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className={style.row}>
                <div className={style.rowInfo}>
                  <span className={style.rowLabel}>动态封面主题色</span>
                  <span className={style.rowDesc}>根据当前播放的专辑封面自动适配界面强调色</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={dynamicCoverAccent}
                  className={cls(style.switchBtn, dynamicCoverAccent && style.switchBtnOn)}
                  onClick={handleToggleDynamicAccent}
                >
                  <span className={style.switchThumb} />
                </button>
              </div>
            </div>
          </section>

          <section className={style.section}>
            <div className={style.sectionTitle}>播放</div>
            <div className={style.card}>
              <div className={style.row}>
                <div className={style.rowInfo}>
                  <span className={style.rowLabel}>无损音频自动转码</span>
                  <span className={style.rowDesc}>
                    大于 20MB 的无损音频自动转为 320kbps MP3 播放并缓存至服务端
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={losslessTranscode}
                  className={cls(style.switchBtn, losslessTranscode && style.switchBtnOn)}
                  onClick={handleToggleLosslessTranscode}
                >
                  <span className={style.switchThumb} />
                </button>
              </div>
            </div>
          </section>

          <section className={style.section}>
            <div className={style.sectionTitle}>曲库与索引维护</div>
            <div className={style.card}>
              <div className={style.rowColumn}>
                <div className={style.rowInfo}>
                  <span className={style.rowLabel}>扫描曲库</span>
                  <span className={style.rowDesc}>
                    {isScanning && scanStatus
                      ? `${scanStatus.phase} | 发现 ${scanStatus.discovered} | 进度 ${scanStatus.processed}/${scanStatus.queued} | 跳过 ${scanStatus.skipped}`
                      : scanStatus?.lastFinishedAt
                        ? `上次扫描：${formatScanSummary(scanStatus)}`
                        : '增量扫描音乐目录并更新元信息'}
                  </span>
                </div>

                <div className={style.btnRow}>
                  <button
                    type="button"
                    className={style.btnPrimary}
                    disabled={isScanning}
                    onClick={handleScanLibrary}
                  >
                    {isScanning ? '扫描中...' : '立即扫描'}
                  </button>
                  <button
                    type="button"
                    className={style.btnSecondary}
                    disabled={isScanning}
                    onClick={handlePruneLibrary}
                  >
                    清理无效数据
                  </button>
                  <button
                    type="button"
                    className={style.btnSecondary}
                    onClick={() => setLogsOpen((v) => !v)}
                  >
                    {logsOpen ? '收起日志' : `实时日志 (${logs.length})`}
                  </button>
                </div>

                {logsOpen && (
                  <div className={style.logContainer}>
                    <div className={style.logHeader}>
                      <span
                        className={
                          sseState === 'connected' ? style.sseConnected : style.sseReconnecting
                        }
                      >
                        {SSE_STATE_LABEL[sseState]}
                      </span>
                      <span className={style.logCount}>{logs.length} 条</span>
                    </div>
                    <div className={style.logPanel} ref={logBoxRef}>
                      {logs.length === 0 ? (
                        <div className={style.logEmpty}>暂无扫描日志</div>
                      ) : (
                        logs.map((entry) => (
                          <div
                            key={entry.id}
                            className={cls(style.logLine, logLevelClass(entry.level))}
                          >
                            <span className={style.logMeta}>
                              [{formatLogTime(entry.ts)}] [{entry.phase}]
                            </span>{' '}
                            <span>{entry.message}</span>
                            {entry.path && (
                              <span className={style.logPath}> ({entry.path})</span>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className={style.row}>
                <div className={style.rowInfo}>
                  <span className={style.rowLabel}>扫描时清理失效曲目</span>
                  <span className={style.rowDesc}>移除磁盘上已不存在的歌曲记录</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pruneMissing}
                  disabled={isScanning}
                  className={cls(style.switchBtn, pruneMissing && style.switchBtnOn)}
                  onClick={() => setPruneMissing((v) => !v)}
                >
                  <span className={style.switchThumb} />
                </button>
              </div>

              <div className={style.row}>
                <div className={style.rowInfo}>
                  <span className={style.rowLabel}>重建专辑索引</span>
                  <span className={style.rowDesc}>从现有曲库重新聚合专辑信息与封面</span>
                </div>
                <button
                  type="button"
                  className={style.btnSecondary}
                  disabled={albumScanning}
                  onClick={handleScanAlbums}
                >
                  {albumScanning ? '处理中...' : '执行重建'}
                </button>
              </div>

              <div className={style.row}>
                <div className={style.rowInfo}>
                  <span className={style.rowLabel}>重建歌手索引</span>
                  <span className={style.rowDesc}>重新提取歌手列表并在后台刮削缺失头像</span>
                </div>
                <button
                  type="button"
                  className={style.btnSecondary}
                  disabled={artistScanning}
                  onClick={handleScanArtists}
                >
                  {artistScanning ? '处理中...' : '执行重建'}
                </button>
              </div>

              <div className={style.row}>
                <div className={style.rowInfo}>
                  <span className={style.rowLabel}>语义标签维护</span>
                  <span className={style.rowDesc}>查看并人工校对曲库风格、情绪与场景语义标签</span>
                </div>
                <button
                  type="button"
                  className={style.btnSecondary}
                  onClick={handleOpenSemantics}
                >
                  前往维护
                </button>
              </div>
            </div>
          </section>

          <section className={style.section}>
            <div className={style.sectionTitle}>身份与统计</div>
            <div className={style.card}>
              <div className={style.rowColumn}>
                <div className={style.fieldGroup}>
                  <label className={style.fieldLabel} htmlFor="setting-user-id">
                    用户标识（可选）
                  </label>
                  <input
                    id="setting-user-id"
                    type="text"
                    className={style.input}
                    placeholder="用于播放统计归属（留空使用默认用户）"
                    value={userId}
                    onChange={(e) => setUserId(e.target.value)}
                  />
                </div>
                <div className={style.btnRow}>
                  <button type="button" className={style.btnPrimary} onClick={handleSaveIdentity}>
                    保存配置
                  </button>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>,
    document.body
  )
}

export default SettingModal
