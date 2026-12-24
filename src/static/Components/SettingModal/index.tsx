import * as React from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import cls from 'classnames'
import { useAtom, useAtomValue, useStore } from 'jotai'
import * as style from './SettingModal.module.less'
import { ROUTES } from '../../consts'
import {
  abortLibraryTask,
  startLibraryTask,
  type LibraryTask,
  type TaskKind,
  type TaskLogEntry,
  type TaskState,
} from '../../API'
import {
  currentTaskAtom,
  dynamicCoverAccentAtom,
  lastTaskAtom,
  losslessTranscodeAtom,
  settingModalFocusLogsAtom,
  settingModalOpenAtom,
  sseStateAtom,
  taskLogsAtom,
  themeModeAtom,
  type SseState,
} from '../../model/settings'
import {
  formatTaskProgress,
  formatTaskSummary,
  TASK_KIND_LABEL,
  TASK_PHASE_LABEL,
  TASK_TRIGGER_LABEL,
} from '../../hooks/useLibraryTaskStream'
import {
  applyThemeMode,
  saveDynamicCoverAccent,
  saveLosslessTranscode,
  type ThemeMode,
} from '../../utils/darkmodeHelper'
import { confirm } from '../ModalBox/Confirm'
import { toast } from '../ModalBox/Toast'

const { useEffect, useRef, useState } = React

const USER_ID_KEY = 'music_server_user_id'

const SSE_STATE_LABEL: Record<SseState, string> = {
  connecting: '连接中',
  connected: 'SSE 已连接',
  reconnecting: '重连中',
}

const TASK_STATE_LABEL: Record<TaskState, string> = {
  queued: '排队中',
  running: '执行中',
  done: '已完成',
  failed: '失败',
  aborted: '已中止',
}

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

const formatLogTime = (ts: number) => {
  const d = new Date(ts)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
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
  const store = useStore()
  const [open, setOpen] = useAtom(settingModalOpenAtom)
  const [focusLogs, setFocusLogs] = useAtom(settingModalFocusLogsAtom)
  const [themeMode, setThemeMode] = useAtom(themeModeAtom)
  const [dynamicCoverAccent, setDynamicCoverAccent] = useAtom(dynamicCoverAccentAtom)
  const [losslessTranscode, setLosslessTranscode] = useAtom(losslessTranscodeAtom)
  const [currentTask, setCurrentTask] = useAtom(currentTaskAtom)
  const lastTask = useAtomValue(lastTaskAtom)
  const logs = useAtomValue(taskLogsAtom)
  const sseState = useAtomValue(sseStateAtom)

  const [logsOpen, setLogsOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [submittingKind, setSubmittingKind] = useState<TaskKind | null>(null)
  const [abortingTaskId, setAbortingTaskId] = useState<string | null>(null)
  const [userId, setUserId] = useState(() => readStorage(USER_ID_KEY))

  const logBoxRef = useRef<HTMLDivElement | null>(null)
  const submittingKindRef = useRef<TaskKind | null>(null)

  const isMaintenanceBusy = Boolean(currentTask) || submittingKind !== null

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

  const startTask = async (kind: TaskKind) => {
    const existing = store.get(currentTaskAtom)
    if (existing) {
      toast({ text: `已有任务在运行：${TASK_KIND_LABEL[existing.kind]}`, type: 'warning' })
      return
    }
    if (submittingKindRef.current) return
    submittingKindRef.current = kind
    setSubmittingKind(kind)
    setLogsOpen(true)
    try {
      const resp = await startLibraryTask(kind)
      const task = resp?.data?.task
      // Guard against fast tasks whose SSE task.done arrived before this HTTP 202 response
      if (task && store.get(lastTaskAtom)?.taskId !== task.taskId) {
        setCurrentTask(task)
      }
    } catch (err) {
      if (axios.isAxiosError(err) && err.response?.status === 409) {
        const running = (err.response.data as { current?: LibraryTask } | undefined)?.current
        if (running) {
          setCurrentTask(running)
        }
        toast({
          text: running ? `已有任务在运行：${TASK_KIND_LABEL[running.kind]}` : '已有任务在运行',
          type: 'warning',
        })
      } else {
        toast({ text: `${TASK_KIND_LABEL[kind]}启动失败`, type: 'error' })
      }
    } finally {
      submittingKindRef.current = null
      setSubmittingKind(null)
    }
  }

  const handleScanLibrary = () => {
    void startTask('scan')
  }

  const handleFullSync = () => {
    if (isMaintenanceBusy) return
    confirm({
      title: '完整同步将扫描全部曲库，并删除磁盘上已不存在的曲目记录，确定继续吗？',
      options: [
        {
          text: '开始完整同步',
          action: () => {
            void startTask('sync')
          },
        },
        {
          text: '取消',
          action: () => {},
        },
      ],
    })
  }

  const handlePruneLibrary = () => {
    if (isMaintenanceBusy) return
    confirm({
      title: '仅清理失效记录将移除磁盘上已不存在的歌曲记录（不会扫描新增文件），确定继续吗？',
      options: [
        {
          text: '开始清理',
          action: () => {
            void startTask('prune')
          },
        },
        {
          text: '取消',
          action: () => {},
        },
      ],
    })
  }

  const handleRebuildAlbums = () => {
    void startTask('rebuild_albums')
  }

  const handleRebuildArtists = () => {
    void startTask('rebuild_artists')
  }

  const handleViewProgress = () => {
    setLogsOpen(true)
    window.setTimeout(() => {
      if (logBoxRef.current) {
        logBoxRef.current.scrollTop = logBoxRef.current.scrollHeight
      }
    }, 0)
  }

  const handleAbortTask = async () => {
    const target = store.get(currentTaskAtom)
    if (!target || abortingTaskId === target.taskId) return
    setAbortingTaskId(target.taskId)
    try {
      await abortLibraryTask(target.taskId)
    } catch (err) {
      if (axios.isAxiosError(err) && (err.response?.status === 404 || err.response?.status === 409)) {
        toast({ text: '任务已结束', type: 'info' })
      } else {
        toast({ text: '中止请求失败', type: 'error' })
      }
    } finally {
      setAbortingTaskId((prev) => (prev === target.taskId ? null : prev))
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

  const logLevelClass = (level: TaskLogEntry['level']) => {
    if (level === 'error') return style.logError
    if (level === 'warn') return style.logWarn
    return style.logInfo
  }

  const activePhaseLabel = currentTask
    ? TASK_PHASE_LABEL[currentTask.phase] || currentTask.phase
    : ''
  const activeProgressText = currentTask ? formatTaskProgress(currentTask) : ''
  const activeTotal = currentTask?.progress?.total ?? 0
  const activeDone = currentTask?.progress?.done ?? 0
  const activePercent = activeTotal > 0 ? Math.min(100, Math.max(0, Math.round((activeDone / activeTotal) * 100))) : 0

  const lastSummaryText = lastTask ? formatTaskSummary(lastTask) : ''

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
                  {!currentTask && (
                    <span className={style.rowDesc}>
                      {lastTask
                        ? `上次：${TASK_KIND_LABEL[lastTask.kind]}（${TASK_STATE_LABEL[lastTask.state]}）${lastSummaryText ? ` · ${lastSummaryText}` : ''}`
                        : '增量扫描音乐目录并更新元信息'}
                    </span>
                  )}
                </div>

                {currentTask && (
                  <div className={style.activeTaskBanner}>
                    <div className={style.activeTaskHeader}>
                      <div className={style.activeTaskInfo}>
                        <span className={style.activeTaskDot} />
                        <span className={style.activeTaskTitle}>
                          正在执行：{TASK_KIND_LABEL[currentTask.kind]}（{TASK_TRIGGER_LABEL[currentTask.trigger]}）
                        </span>
                      </div>
                      <span className={style.activeTaskProgress}>
                        {activeProgressText ? `${activePhaseLabel} ${activeProgressText}` : activePhaseLabel}
                      </span>
                    </div>
                    {activeTotal > 0 && (
                      <div className={style.activeTaskTrack}>
                        <div className={style.activeTaskFill} style={{ width: `${activePercent}%` }} />
                      </div>
                    )}
                    <div className={style.btnRow}>
                      <button
                        type="button"
                        className={style.btnSecondary}
                        onClick={handleViewProgress}
                      >
                        查看进度
                      </button>
                      <button
                        type="button"
                        className={style.btnDanger}
                        disabled={abortingTaskId === currentTask.taskId}
                        onClick={handleAbortTask}
                      >
                        {abortingTaskId === currentTask.taskId ? '中止中...' : '中止'}
                      </button>
                    </div>
                  </div>
                )}

                <div className={style.btnRow}>
                  <button
                    type="button"
                    className={style.btnPrimary}
                    disabled={isMaintenanceBusy}
                    onClick={handleScanLibrary}
                  >
                    {currentTask?.kind === 'scan' || submittingKind === 'scan' ? '扫描中...' : '扫描新增与变更'}
                  </button>
                  <button
                    type="button"
                    className={style.btnSecondary}
                    disabled={isMaintenanceBusy}
                    onClick={handleFullSync}
                  >
                    {currentTask?.kind === 'sync' || submittingKind === 'sync' ? '同步中...' : '完整同步'}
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
                        <div className={style.logEmpty}>暂无任务日志</div>
                      ) : (
                        logs.map((entry) => (
                          <div
                            key={entry.id}
                            className={cls(style.logLine, logLevelClass(entry.level))}
                          >
                            <span className={style.logMeta}>
                              [{formatLogTime(entry.ts)}] [{TASK_KIND_LABEL[entry.kind] || entry.kind}] [{TASK_PHASE_LABEL[entry.phase] || entry.phase}]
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

              <button
                type="button"
                className={style.collapseToggle}
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((v) => !v)}
              >
                <span className={cls(style.collapseArrow, advancedOpen && style.collapseArrowOpen)}>
                  ▸
                </span>
                <span className={style.collapseLabel}>高级维护</span>
              </button>

              {advancedOpen && (
                <div className={style.advancedGroup}>
                  <div className={style.row}>
                    <div className={style.rowInfo}>
                      <span className={style.rowLabel}>仅清理失效记录</span>
                      <span className={style.rowDesc}>
                        移除磁盘上已不存在的歌曲记录（不扫描新增文件）
                      </span>
                    </div>
                    <button
                      type="button"
                      className={style.btnSecondary}
                      disabled={isMaintenanceBusy}
                      onClick={handlePruneLibrary}
                    >
                      {currentTask?.kind === 'prune' || submittingKind === 'prune' ? '清理中...' : '仅清理失效记录'}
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
                      disabled={isMaintenanceBusy}
                      onClick={handleRebuildAlbums}
                    >
                      {currentTask?.kind === 'rebuild_albums' || submittingKind === 'rebuild_albums' ? '重建中...' : '执行重建'}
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
                      disabled={isMaintenanceBusy}
                      onClick={handleRebuildArtists}
                    >
                      {currentTask?.kind === 'rebuild_artists' || submittingKind === 'rebuild_artists' ? '重建中...' : '执行重建'}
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
              )}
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
