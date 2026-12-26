import { useCallback, useEffect, useRef } from 'react'
import { useSetAtom, useStore } from 'jotai'
import {
  LIBRARY_TASK_EVENTS_URL,
  type LibraryTask,
  type TaskKind,
  type TaskLogEntry,
  type TaskSnapshot,
  type TaskTrigger,
} from '../API'
import {
  albumRefreshKeyAtom,
  artistRefreshKeyAtom,
  currentTaskAtom,
  lastTaskAtom,
  libraryRefreshKeyAtom,
  settingModalFocusErrorsAtom,
  settingModalFocusLogsAtom,
  settingModalOpenAtom,
  sseStateAtom,
  taskLogsAtom,
} from '../model/settings'
import { toast } from '../Components/ModalBox/Toast'

const MAX_CLIENT_LOGS = 500
const RECONNECT_DELAY_MS = 2500

export const TASK_KIND_LABEL: Record<TaskKind, string> = {
  scan: '扫描新增与变更',
  sync: '完整同步',
  prune: '仅清理失效记录',
  rebuild_albums: '重建专辑索引',
  rebuild_artists: '重建歌手索引',
  merge_artists: '合并歌手',
}

export const TASK_TRIGGER_LABEL: Record<TaskTrigger, string> = {
  user: '手动',
  schedule: '定时',
}

export const TASK_PHASE_LABEL: Record<string, string> = {
  idle: '空闲',
  discovering: '扫描目录',
  parsing: '解析曲目',
  pruning: '清理记录',
  compacting: '更新索引与压缩',
  collecting: '收集曲目',
  rebuilding: '重建中',
  cleanup: '清理空专辑',
  loading: '读取数据',
  aggregating: '聚合歌手',
  building: '生成索引',
  saving: '保存数据',
  enqueue_covers: '排队刮削头像',
}

export const formatTaskProgress = (task: LibraryTask): string => {
  const done = task.progress?.done ?? 0
  const total = task.progress?.total ?? 0
  if (total > 0) return `${done}/${total}`
  if (done > 0) return `${done}`
  return ''
}

export const formatTaskSummary = (task: LibraryTask): string => {
  const summary = task.summary || {}
  if (task.kind === 'rebuild_albums') {
    const count = Number(summary.count ?? summary.total ?? task.progress?.done ?? 0)
    const deletedAlbums = Number(summary.deletedAlbums ?? 0)
    const failed = Number(summary.failed ?? task.errors?.length ?? 0)
    const parts = [`${count} 首`]
    if (deletedAlbums > 0) parts.push(`清理空专辑 ${deletedAlbums} 个`)
    if (failed > 0) parts.push(`${failed} 失败`)
    return parts.join(' · ')
  }
  if (task.kind === 'rebuild_artists') {
    const total = Number(summary.total ?? task.progress?.done ?? 0)
    const pruned = Number(summary.pruned ?? 0)
    const queuedCovers = Number(summary.queuedCovers ?? 0)
    const parts = [`${total} 位`]
    if (pruned > 0) parts.push(`清理 ${pruned} 位`)
    if (queuedCovers > 0) parts.push(`后台刮削 ${queuedCovers} 个头像`)
    return parts.join(' · ')
  }

  const added = Number(summary.added ?? 0)
  const updated = Number(summary.updated ?? 0)
  const pruned = Number(summary.pruned ?? 0)
  const failed = Number(summary.failed ?? task.errors?.length ?? 0)
  const parts: string[] = []
  if (task.kind !== 'prune' || added > 0) {
    parts.push(`+${added} 新增`)
  }
  if (updated > 0) parts.push(`${updated} 更新`)
  if (pruned > 0 || task.kind === 'prune') parts.push(`${pruned} 清理`)
  if (failed > 0) parts.push(`${failed} 失败`)
  return parts.join(' · ')
}

export const formatTaskDoneToast = (
  task: LibraryTask
): { text: string; type: 'success' | 'warning' | 'error' } => {
  const label = TASK_KIND_LABEL[task.kind] || task.kind
  if (task.state === 'aborted') {
    const summaryText = formatTaskSummary(task)
    return {
      text: summaryText ? `${label}已中止（${summaryText}）` : `${label}已中止`,
      type: 'warning',
    }
  }
  if (task.state === 'failed') {
    const reason = task.errors?.[0]?.error
    return {
      text: reason ? `${label}失败：${reason}` : `${label}失败`,
      type: 'error',
    }
  }

  const summary = task.summary || {}
  const failed = Number(summary.failed ?? 0)
  const errorCount = task.errors?.length ?? 0
  const hasIssues = failed > 0 || errorCount > 0
  if (task.kind === 'rebuild_albums') {
    const count = Number(summary.count ?? summary.total ?? task.progress?.done ?? 0)
    const deletedAlbums = Number(summary.deletedAlbums ?? 0)
    const extras: string[] = [`${count} 首`]
    if (deletedAlbums > 0) extras.push(`清理空专辑 ${deletedAlbums} 个`)
    if (failed > 0) extras.push(`${failed} 失败`)
    else if (errorCount > 0) extras.push(`${errorCount} 项错误`)
    return {
      text: `专辑索引重建完成（${extras.join('，')}）`,
      type: hasIssues ? 'warning' : 'success',
    }
  }
  if (task.kind === 'rebuild_artists') {
    const total = Number(summary.total ?? task.progress?.done ?? 0)
    const queuedCovers = Number(summary.queuedCovers ?? 0)
    const extras: string[] = [`${total} 位`]
    if (queuedCovers > 0) extras.push(`后台刮削 ${queuedCovers} 个头像`)
    if (failed > 0) extras.push(`${failed} 失败`)
    else if (errorCount > 0) extras.push(`${errorCount} 项错误`)
    return {
      text: `歌手索引重建完成（${extras.join('，')}）`,
      type: hasIssues ? 'warning' : 'success',
    }
  }

  const donePrefix: Record<'scan' | 'sync' | 'prune', string> = {
    scan: '扫描完成',
    sync: '完整同步完成',
    prune: '清理失效记录完成',
  }
  let summaryText = formatTaskSummary(task)
  if (failed === 0 && errorCount > 0) {
    summaryText = summaryText ? `${summaryText} · ${errorCount} 项错误` : `${errorCount} 项错误`
  }
  return {
    text: `${donePrefix[task.kind]}：${summaryText}`,
    type: hasIssues ? 'warning' : 'success',
  }
}

const appendLogsDeduped = (prev: TaskLogEntry[], incoming: TaskLogEntry[]): TaskLogEntry[] => {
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
 * 全局唯一 SSE 任务流 Hook，应仅在应用根组件挂载一次。
 * 负责连接、重连续传（afterId/taskId + Last-Event-ID）、日志去重、按 kind 失效缓存以及完成提示。
 */
export const useLibraryTaskStream = () => {
  const store = useStore()
  const setCurrentTask = useSetAtom(currentTaskAtom)
  const setLastTask = useSetAtom(lastTaskAtom)
  const setLogs = useSetAtom(taskLogsAtom)
  const setSseState = useSetAtom(sseStateAtom)
  const setSettingModalOpen = useSetAtom(settingModalOpenAtom)
  const setSettingModalFocusLogs = useSetAtom(settingModalFocusLogsAtom)
  const setSettingModalFocusErrors = useSetAtom(settingModalFocusErrorsAtom)
  const setLibraryRefreshKey = useSetAtom(libraryRefreshKeyAtom)
  const setAlbumRefreshKey = useSetAtom(albumRefreshKeyAtom)
  const setArtistRefreshKey = useSetAtom(artistRefreshKeyAtom)

  const eventSourceRef = useRef<EventSource | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const lastLogIdRef = useRef(0)
  const lastTaskIdRef = useRef<string | null>(null)
  const observedRunningTaskIdsRef = useRef<Set<string>>(new Set())
  const toastedTaskIdsRef = useRef<Set<string>>(new Set())
  const mountedRef = useRef(true)

  const refreshByKind = useCallback(
    (kind: TaskKind) => {
      if (kind === 'rebuild_albums') {
        setAlbumRefreshKey((k) => k + 1)
      } else if (kind === 'rebuild_artists') {
        setArtistRefreshKey((k) => k + 1)
      } else {
        setLibraryRefreshKey((k) => k + 1)
        setAlbumRefreshKey((k) => k + 1)
        setArtistRefreshKey((k) => k + 1)
      }
    },
    [setAlbumRefreshKey, setArtistRefreshKey, setLibraryRefreshKey]
  )

  const handleTaskDone = useCallback(
    (task: LibraryTask) => {
      if (!observedRunningTaskIdsRef.current.has(task.taskId)) {
        return
      }
      if (toastedTaskIdsRef.current.has(task.taskId)) {
        return
      }
      observedRunningTaskIdsRef.current.delete(task.taskId)
      toastedTaskIdsRef.current.add(task.taskId)
      const { text, type } = formatTaskDoneToast(task)
      const errorCount = task.errors?.length ?? 0
      const hasFailures = errorCount > 0 || task.state === 'failed' || Number(task.summary?.failed ?? 0) > 0
      toast({
        text,
        type,
        ...(hasFailures
          ? {
              action: {
                label: '查看失败',
                onClick: () => {
                  if (errorCount > 0) {
                    setSettingModalFocusErrors(true)
                  } else {
                    setSettingModalFocusLogs(true)
                  }
                  setSettingModalOpen(true)
                },
              },
            }
          : {}),
      })
      if (task.state === 'done' || task.state === 'aborted') {
        refreshByKind(task.kind)
      }
    },
    [refreshByKind, setSettingModalFocusErrors, setSettingModalFocusLogs, setSettingModalOpen]
  )

  // 当 HTTP 202 先于 SSE 写入 currentTaskAtom 时同步记录，避免快任务漏掉完成 toast
  useEffect(() => {
    const recordActiveTask = () => {
      const active = store.get(currentTaskAtom)
      if (active?.taskId) {
        observedRunningTaskIdsRef.current.add(active.taskId)
      }
    }
    recordActiveTask()
    return store.sub(currentTaskAtom, recordActiveTask)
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
      if (isReconnect && lastTaskIdRef.current) {
        params.set('taskId', lastTaskIdRef.current)
      }
      const url = params.toString()
        ? `${LIBRARY_TASK_EVENTS_URL}?${params.toString()}`
        : LIBRARY_TASK_EVENTS_URL

      setSseState(isReconnect ? 'reconnecting' : 'connecting')
      const es = new EventSource(url)
      eventSourceRef.current = es

      es.addEventListener('snapshot', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const snapshot = JSON.parse(ev.data) as TaskSnapshot
          setSseState('connected')
          setCurrentTask(snapshot.current)
          setLastTask(snapshot.last)

          if (snapshot.latestLogId > lastLogIdRef.current) {
            lastLogIdRef.current = snapshot.latestLogId
          }
          for (const item of snapshot.logs) {
            if (item.id > lastLogIdRef.current) {
              lastLogIdRef.current = item.id
            }
          }

          const activeOrLastId = snapshot.current?.taskId ?? snapshot.last?.taskId ?? null
          if (activeOrLastId) {
            lastTaskIdRef.current = activeOrLastId
          }

          if (snapshot.reset) {
            setLogs(snapshot.logs.slice(-MAX_CLIENT_LOGS))
          } else if (snapshot.logs.length > 0) {
            setLogs((prev) => appendLogsDeduped(prev, snapshot.logs))
          }

          if (snapshot.current?.taskId) {
            observedRunningTaskIdsRef.current.add(snapshot.current.taskId)
          } else if (snapshot.last) {
            handleTaskDone(snapshot.last)
          }
        } catch {
          // ignore malformed SSE payload
        }
      })

      es.addEventListener('task.status', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const payload = JSON.parse(ev.data) as { task: LibraryTask }
          const task = payload?.task
          if (!task) return
          setSseState('connected')
          if (task.taskId !== lastTaskIdRef.current) {
            lastTaskIdRef.current = task.taskId
            lastLogIdRef.current = 0
            setLogs([])
          }
          observedRunningTaskIdsRef.current.add(task.taskId)
          setCurrentTask(task)
        } catch {
          // ignore
        }
      })

      es.addEventListener('task.log', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const payload = JSON.parse(ev.data) as { entry: TaskLogEntry }
          const entry = payload?.entry
          if (!entry) return
          setSseState('connected')
          if (entry.id > lastLogIdRef.current) {
            lastLogIdRef.current = entry.id
          }
          if (entry.taskId !== lastTaskIdRef.current) {
            lastTaskIdRef.current = entry.taskId
            setLogs([entry])
          } else {
            setLogs((prev) => appendLogsDeduped(prev, [entry]))
          }
        } catch {
          // ignore
        }
      })

      es.addEventListener('task.done', (ev: MessageEvent) => {
        if (!mountedRef.current) return
        try {
          const payload = JSON.parse(ev.data) as { task: LibraryTask }
          const task = payload?.task
          if (!task) return
          setSseState('connected')
          lastTaskIdRef.current = task.taskId
          setCurrentTask(null)
          setLastTask(task)
          handleTaskDone(task)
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
  }, [handleTaskDone, setCurrentTask, setLastTask, setLogs, setSseState])
}
