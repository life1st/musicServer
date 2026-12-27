import * as React from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import axios from 'axios'
import { useAtom, useAtomValue, useStore } from 'jotai'
import { ROUTES } from '../../consts'
import {
  abortLibraryTask,
  batchFetchAlbumCoversApi,
  batchFetchArtistCoversApi,
  getPrunePreview,
  startLibraryTask,
  type LibraryTask,
  type PrunePreview,
  type TaskKind,
} from '../../API'
import {
  currentTaskAtom,
  dynamicCoverAccentAtom,
  lastTaskAtom,
  losslessTranscodeAtom,
  settingModalFocusErrorsAtom,
  settingModalFocusLogsAtom,
  settingModalOpenAtom,
  sseStateAtom,
  taskLogsAtom,
  themeModeAtom,
} from '../../model/settings'
import { TASK_KIND_LABEL } from '../../hooks/useLibraryTaskStream'
import {
  applyThemeMode,
  saveDynamicCoverAccent,
  saveLosslessTranscode,
  type ThemeMode,
} from '../../utils/darkmodeHelper'
import { readStorage, writeStorage } from '../../utils/storage'
import { toast } from '../ModalBox/Toast'
import { GeneralSection, IdentitySection } from './GeneralSection'
import { LibraryMaintenanceSection } from './LibraryMaintenanceSection'
import { showPruneConfirmModal } from './PruneConfirmModal'

const { useEffect, useRef, useState } = React

const USER_ID_KEY = 'music_server_user_id'

export const SettingModal: React.FC = () => {
  const navi = useNavigate()
  const store = useStore()
  const [open, setOpen] = useAtom(settingModalOpenAtom)
  const [focusLogs, setFocusLogs] = useAtom(settingModalFocusLogsAtom)
  const [focusErrors, setFocusErrors] = useAtom(settingModalFocusErrorsAtom)
  const [themeMode, setThemeMode] = useAtom(themeModeAtom)
  const [dynamicCoverAccent, setDynamicCoverAccent] = useAtom(dynamicCoverAccentAtom)
  const [losslessTranscode, setLosslessTranscode] = useAtom(losslessTranscodeAtom)
  const [currentTask, setCurrentTask] = useAtom(currentTaskAtom)
  const lastTask = useAtomValue(lastTaskAtom)
  const logs = useAtomValue(taskLogsAtom)
  const sseState = useAtomValue(sseStateAtom)

  const [logsOpen, setLogsOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [activeErrorsOpen, setActiveErrorsOpen] = useState(false)
  const [lastErrorsOpen, setLastErrorsOpen] = useState(false)
  const [previewingKind, setPreviewingKind] = useState<'sync' | 'prune' | null>(null)
  const [submittingKind, setSubmittingKind] = useState<TaskKind | null>(null)
  const [abortingTaskId, setAbortingTaskId] = useState<string | null>(null)
  const [userId, setUserId] = useState(() => readStorage(USER_ID_KEY))

  const logBoxRef = useRef<HTMLDivElement | null>(null)
  const activeErrorBoxRef = useRef<HTMLDivElement | null>(null)
  const lastErrorBoxRef = useRef<HTMLDivElement | null>(null)
  const submittingKindRef = useRef<TaskKind | null>(null)
  const previewingKindRef = useRef<'sync' | 'prune' | null>(null)
  const openRef = useRef(open)

  const isMaintenanceBusy = Boolean(currentTask) || submittingKind !== null || previewingKind !== null

  useEffect(() => {
    openRef.current = open
  }, [open])

  useEffect(() => {
    setLastErrorsOpen(false)
  }, [lastTask?.taskId])

  useEffect(() => {
    setActiveErrorsOpen(false)
  }, [currentTask?.taskId])

  useEffect(() => {
    if (!open) return
    setUserId(readStorage(USER_ID_KEY))
    if (focusLogs) {
      setLogsOpen(true)
      setFocusLogs(false)
    }
    if (focusErrors) {
      if (currentTask?.errors?.length) {
        setActiveErrorsOpen(true)
        window.setTimeout(() => {
          activeErrorBoxRef.current?.scrollIntoView({ block: 'nearest' })
        }, 0)
      } else if (lastTask?.errors?.length) {
        setLastErrorsOpen(true)
        window.setTimeout(() => {
          lastErrorBoxRef.current?.scrollIntoView({ block: 'nearest' })
        }, 0)
      }
      setFocusErrors(false)
    }
  }, [open, focusLogs, setFocusLogs, focusErrors, setFocusErrors, currentTask, lastTask])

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
      const alreadyFinishedViaStream = task && store.get(lastTaskAtom)?.taskId === task.taskId
      if (task && !alreadyFinishedViaStream) {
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

  const openDestructiveConfirm = async (kind: 'sync' | 'prune') => {
    if (isMaintenanceBusy || previewingKindRef.current) return
    previewingKindRef.current = kind
    setPreviewingKind(kind)
    let preview: PrunePreview | null = null
    try {
      const resp = await getPrunePreview()
      preview = resp?.data || null
    } catch {
      preview = null
    } finally {
      previewingKindRef.current = null
      setPreviewingKind(null)
    }

    if (!openRef.current) return

    if (preview && kind === 'prune' && preview.total === 0 && !preview.skippedReason) {
      toast({ text: '没有需要清理的记录', type: 'info' })
      return
    }

    showPruneConfirmModal({
      kind,
      preview,
      onConfirm: () => {
        void startTask(kind)
      },
    })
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

  const [fetchingAlbumCovers, setFetchingAlbumCovers] = useState(false)
  const [fetchingArtistCovers, setFetchingArtistCovers] = useState(false)

  const handleFetchAlbumCovers = async () => {
    if (fetchingAlbumCovers) return
    setFetchingAlbumCovers(true)
    try {
      const resp = await batchFetchAlbumCoversApi()
      const queued = Number(resp.data?.queued ?? 0)
      toast({
        text: queued > 0 ? `已加入后台抓取队列：${queued} 张专辑封面` : '当前没有待补全的专辑封面',
        type: 'info',
      })
    } catch {
      toast({ text: '触发批量补全专辑封面失败', type: 'error' })
    } finally {
      setFetchingAlbumCovers(false)
    }
  }

  const handleFetchArtistCovers = async () => {
    if (fetchingArtistCovers) return
    setFetchingArtistCovers(true)
    try {
      const resp = await batchFetchArtistCoversApi()
      const queued = Number(resp.data?.queued ?? 0)
      toast({
        text: queued > 0 ? `已加入后台抓取队列：${queued} 位歌手头像` : '当前没有待补全的歌手头像',
        type: 'info',
      })
    } catch {
      toast({ text: '触发批量补全歌手头像失败', type: 'error' })
    } finally {
      setFetchingArtistCovers(false)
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

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] bg-overlay flex items-center justify-center p-4 box-border backdrop-blur-[4px]"
      role="dialog"
      aria-modal="true"
      aria-label="设置"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setOpen(false)
        }
      }}
    >
      <div className="w-full max-w-[520px] max-h-[min(86vh,720px)] bg-bg text-text border border-border rounded-[var(--radius-lg)] shadow-[var(--shadow-lg)] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-[18px] py-[14px] bg-surface border-b border-border shrink-0">
          <h2 className="text-[17px] font-semibold text-text m-0">设置</h2>
          <button
            type="button"
            className="w-8 h-8 rounded-[var(--radius-pill)] border-0 bg-transparent text-text-secondary inline-flex items-center justify-center cursor-pointer text-[18px] leading-none transition-colors duration-150 hover:bg-surface-elevated hover:text-text"
            aria-label="关闭设置"
            onClick={() => setOpen(false)}
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-[18px] pt-4 pb-5 flex flex-col gap-4">
          <GeneralSection
            themeMode={themeMode}
            dynamicCoverAccent={dynamicCoverAccent}
            losslessTranscode={losslessTranscode}
            onThemeChange={handleThemeChange}
            onToggleDynamicAccent={handleToggleDynamicAccent}
            onToggleLosslessTranscode={handleToggleLosslessTranscode}
          />

          <LibraryMaintenanceSection
            currentTask={currentTask}
            lastTask={lastTask}
            logs={logs}
            sseState={sseState}
            logsOpen={logsOpen}
            advancedOpen={advancedOpen}
            activeErrorsOpen={activeErrorsOpen}
            lastErrorsOpen={lastErrorsOpen}
            previewingKind={previewingKind}
            submittingKind={submittingKind}
            abortingTaskId={abortingTaskId}
            isMaintenanceBusy={isMaintenanceBusy}
            logBoxRef={logBoxRef}
            activeErrorBoxRef={activeErrorBoxRef}
            lastErrorBoxRef={lastErrorBoxRef}
            onToggleLogs={() => setLogsOpen((v) => !v)}
            onToggleAdvanced={() => setAdvancedOpen((v) => !v)}
            onToggleActiveErrors={() => setActiveErrorsOpen((v) => !v)}
            onToggleLastErrors={() => setLastErrorsOpen((v) => !v)}
            onViewProgress={handleViewProgress}
            onAbortTask={handleAbortTask}
            onScanLibrary={() => void startTask('scan')}
            onFullSync={() => void openDestructiveConfirm('sync')}
            onPruneLibrary={() => void openDestructiveConfirm('prune')}
            onRebuildAlbums={() => void startTask('rebuild_albums')}
            onRebuildArtists={() => void startTask('rebuild_artists')}
            onFetchAlbumCovers={() => void handleFetchAlbumCovers()}
            onFetchArtistCovers={() => void handleFetchArtistCovers()}
            fetchingAlbumCovers={fetchingAlbumCovers}
            fetchingArtistCovers={fetchingArtistCovers}
            onOpenSemantics={handleOpenSemantics}
          />

          <IdentitySection
            userId={userId}
            onUserIdChange={setUserId}
            onSaveIdentity={handleSaveIdentity}
          />
        </div>
      </div>
    </div>,
    document.body
  )
}

export default SettingModal
