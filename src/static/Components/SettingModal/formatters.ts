import type { LibraryTask } from '../../API'

export interface TaskMetric {
  label: string
  value: number
  tone?: 'danger'
}

export const pad2 = (n: number): string => String(n).padStart(2, '0')

export const formatLogTime = (ts: number): string => {
  const d = new Date(ts)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

export const formatFinishedTime = (ts: number): string => {
  const now = Date.now()
  const diffMs = Math.max(0, now - ts)
  if (diffMs < 60_000) return '刚刚'
  if (diffMs < 3_600_000) return `${Math.floor(diffMs / 60_000)} 分钟前`
  const d = new Date(ts)
  const today = new Date(now)
  const sameDay =
    d.getFullYear() === today.getFullYear() &&
    d.getMonth() === today.getMonth() &&
    d.getDate() === today.getDate()
  if (sameDay) {
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`
  }
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`
}

export const formatDuration = (durationMs: number): string => {
  const ms = Math.max(0, Math.round(durationMs))
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const totalSec = Math.floor(ms / 1000)
  const mins = Math.floor(totalSec / 60)
  const secs = totalSec % 60
  return `${mins}m ${secs}s`
}

export const formatTrimmedPath = (rawPath: string): string => {
  if (!rawPath) return ''
  const isAbs = rawPath.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(rawPath)
  if (!isAbs) return rawPath
  const parts = rawPath.split(/[\\/]+/).filter(Boolean)
  if (parts.length <= 3) return rawPath
  return `…/${parts.slice(-3).join('/')}`
}

export const getTaskMetrics = (task: LibraryTask): TaskMetric[] => {
  const summary = task.summary || {}
  if (task.kind === 'rebuild_albums') {
    const failed = Number(summary.failed ?? task.errors?.length ?? 0)
    return [
      { label: '曲目数', value: Number(summary.count ?? summary.total ?? task.progress?.done ?? 0) },
      { label: '清理空专辑', value: Number(summary.deletedAlbums ?? 0) },
      { label: '失败', value: failed, ...(failed > 0 ? { tone: 'danger' as const } : {}) },
    ]
  }
  if (task.kind === 'rebuild_artists') {
    return [
      { label: '歌手数', value: Number(summary.total ?? task.progress?.done ?? 0) },
      { label: '清理', value: Number(summary.pruned ?? 0) },
      { label: '头像入队', value: Number(summary.queuedCovers ?? 0) },
    ]
  }
  const failed = Number(summary.failed ?? 0)
  return [
    { label: '新增', value: Number(summary.added ?? 0) },
    { label: '更新', value: Number(summary.updated ?? 0) },
    { label: '跳过', value: Number(summary.skipped ?? 0) },
    { label: '清理', value: Number(summary.pruned ?? 0) },
    { label: '失败', value: failed, ...(failed > 0 ? { tone: 'danger' as const } : {}) },
  ]
}
