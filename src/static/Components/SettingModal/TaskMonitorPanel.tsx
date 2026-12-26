import * as React from 'react'
import cls from 'classnames'
import type { LibraryTask, TaskError, TaskLogEntry, TaskState } from '../../API'
import type { SseState } from '../../model/settings'
import {
  formatTaskProgress,
  TASK_KIND_LABEL,
  TASK_PHASE_LABEL,
  TASK_TRIGGER_LABEL,
} from '../../hooks/useLibraryTaskStream'
import {
  formatDuration,
  formatFinishedTime,
  formatLogTime,
  formatTrimmedPath,
  getTaskMetrics,
} from './formatters'

const SSE_STATE_LABEL: Record<SseState, string> = {
  connecting: '连接中',
  connected: 'SSE 已连接',
  reconnecting: '重连中',
}

const TASK_STATE_LABEL: Record<TaskState, string> = {
  queued: '排队中',
  running: '执行中',
  done: '完成',
  failed: '失败',
  aborted: '已中止',
}

const logLevelClass = (level: TaskLogEntry['level']) => {
  if (level === 'error') return 'text-[#ef5350]'
  if (level === 'warn') return 'text-[#f5a623]'
  return 'text-[#e6edf3]'
}

const getTaskStateBadgeClass = (state?: TaskState): string => {
  if (state === 'failed') return 'text-danger bg-danger-soft'
  if (state === 'aborted') return 'text-warning bg-warning-soft'
  return 'text-success bg-success-soft'
}

const getTaskDurationMs = (task: LibraryTask | null): number => {
  if (!task) return 0
  if (task.summary?.durationMs !== undefined) return Number(task.summary.durationMs)
  if (task.finishedAt) return task.finishedAt - task.startedAt
  return 0
}

const BTN_SECONDARY =
  'border border-border rounded-[var(--radius-sm)] bg-surface-elevated text-text text-[13px] font-medium px-3 py-1.5 cursor-pointer transition-[border-color,background-color,color] duration-150 hover:enabled:border-accent hover:enabled:text-accent disabled:opacity-55 disabled:cursor-not-allowed'
const BTN_DANGER =
  'border border-danger rounded-[var(--radius-sm)] bg-danger-soft text-danger text-[13px] font-medium px-3 py-1.5 cursor-pointer transition-opacity duration-150 hover:enabled:opacity-[0.88] disabled:opacity-55 disabled:cursor-not-allowed'
const WARNING_BANNER =
  'px-[10px] py-[7px] rounded-[var(--radius-xs)] bg-warning-soft border border-warning text-warning text-[12px] leading-[1.45] break-words'

interface ErrorListProps {
  errors: TaskError[]
  expanded: boolean
  onToggle: () => void
  listRef: React.RefObject<HTMLDivElement | null>
}

const ErrorList: React.FC<ErrorListProps> = ({ errors, expanded, onToggle, listRef }) => (
  <>
    <button
      type="button"
      className="self-start border border-danger rounded-[var(--radius-xs)] bg-danger-soft text-danger text-[12px] font-medium px-[9px] py-[3px] cursor-pointer transition-opacity duration-150 hover:opacity-[0.88]"
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {expanded ? `收起失败（${errors.length}）` : `查看失败（${errors.length}）`}
    </button>
    {expanded && (
      <div
        className="max-h-[160px] overflow-y-auto border border-border rounded-[var(--radius-xs)] bg-surface"
        ref={listRef}
      >
        {errors.map((item, idx) => (
          <div
            key={`${item.path}-${idx}`}
            className="px-[9px] py-1.5 border-b border-border flex flex-col gap-0.5 last:border-b-0"
          >
            <span className="text-[11px] font-mono text-text break-all" title={item.path}>
              {formatTrimmedPath(item.path)}
            </span>
            <span className="text-[11px] text-danger leading-[1.4] break-words">{item.error}</span>
          </div>
        ))}
      </div>
    )}
  </>
)

interface TaskStatusCardsProps {
  currentTask: LibraryTask | null
  lastTask: LibraryTask | null
  activeErrorsOpen: boolean
  lastErrorsOpen: boolean
  abortingTaskId: string | null
  activeErrorBoxRef: React.RefObject<HTMLDivElement | null>
  lastErrorBoxRef: React.RefObject<HTMLDivElement | null>
  onToggleActiveErrors: () => void
  onToggleLastErrors: () => void
  onViewProgress: () => void
  onAbortTask: () => void
}

export const TaskStatusCards: React.FC<TaskStatusCardsProps> = ({
  currentTask,
  lastTask,
  activeErrorsOpen,
  lastErrorsOpen,
  abortingTaskId,
  activeErrorBoxRef,
  lastErrorBoxRef,
  onToggleActiveErrors,
  onToggleLastErrors,
  onViewProgress,
  onAbortTask,
}) => {
  const activePhaseLabel = currentTask
    ? TASK_PHASE_LABEL[currentTask.phase] || currentTask.phase
    : ''
  const activeProgressText = currentTask ? formatTaskProgress(currentTask) : ''
  const activeTotal = currentTask?.progress?.total ?? 0
  const activeDone = currentTask?.progress?.done ?? 0
  const activePercent =
    activeTotal > 0 ? Math.min(100, Math.max(0, Math.round((activeDone / activeTotal) * 100))) : 0

  const lastFinishedAt = lastTask?.finishedAt ?? null
  const lastDurationMs = getTaskDurationMs(lastTask)
  const lastMetrics = lastTask ? getTaskMetrics(lastTask) : []
  const lastStateClass = getTaskStateBadgeClass(lastTask?.state)

  return (
    <>
      {!currentTask && lastTask && (
        <div className="flex flex-col gap-2 px-3 py-[10px] rounded-[var(--radius-sm)] border border-border bg-surface-elevated">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span className="text-[13px] font-semibold text-text">
                {TASK_KIND_LABEL[lastTask.kind] || lastTask.kind}
              </span>
              <span className="text-[11px] font-medium text-text-secondary bg-surface border border-border rounded-[var(--radius-pill)] px-[7px] py-px leading-[1.4]">
                {TASK_TRIGGER_LABEL[lastTask.trigger] || lastTask.trigger}
              </span>
            </div>
            <span
              className={cls(
                'text-[11px] font-semibold rounded-[var(--radius-pill)] px-2 py-0.5 leading-[1.4] shrink-0',
                lastStateClass
              )}
            >
              {TASK_STATE_LABEL[lastTask.state] || lastTask.state}
            </span>
          </div>
          <div className="flex items-center gap-[10px] flex-wrap text-[11px] text-text-muted font-mono">
            {lastFinishedAt !== null && (
              <span title={new Date(lastFinishedAt).toLocaleString()}>
                结束于 {formatFinishedTime(lastFinishedAt)}
              </span>
            )}
            <span>耗时 {formatDuration(lastDurationMs)}</span>
          </div>
          <div className="flex items-center flex-wrap gap-1.5">
            {lastMetrics.map((m) => (
              <span
                key={m.label}
                className="inline-flex items-center gap-1 px-2 py-[3px] rounded-[var(--radius-xs)] bg-surface border border-border text-[11px] text-text-secondary"
              >
                <span>{m.label}</span>
                <span
                  className={cls(
                    'font-mono font-semibold',
                    m.tone === 'danger' ? 'text-danger' : 'text-text'
                  )}
                >
                  {m.value}
                </span>
              </span>
            ))}
          </div>
          {lastTask.skippedPruneReason && (
            <div className={WARNING_BANNER}>
              ⚠ {lastTask.skippedPruneReason}
            </div>
          )}
          {lastTask.errors && lastTask.errors.length > 0 && (
            <ErrorList
              errors={lastTask.errors}
              expanded={lastErrorsOpen}
              onToggle={onToggleLastErrors}
              listRef={lastErrorBoxRef}
            />
          )}
        </div>
      )}

      {currentTask && (
        <div className="flex flex-col gap-2 px-3 py-[10px] rounded-[var(--radius-sm)] border border-border bg-accent-soft">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-[7px] min-w-0">
              <span className="w-[7px] h-[7px] rounded-full bg-accent shrink-0 animate-pulse" />
              <span className="text-[13px] font-semibold text-accent">
                正在执行：{TASK_KIND_LABEL[currentTask.kind]}（{TASK_TRIGGER_LABEL[currentTask.trigger]}）
              </span>
            </div>
            <span className="text-[12px] text-text-secondary font-mono">
              {activeProgressText ? `${activePhaseLabel} ${activeProgressText}` : activePhaseLabel}
            </span>
          </div>
          {activeTotal > 0 && (
            <div className="w-full h-1 rounded-[var(--radius-pill)] bg-surface-elevated overflow-hidden">
              <div
                className="h-full rounded-[var(--radius-pill)] bg-accent transition-[width] duration-200"
                style={{ width: `${activePercent}%` }}
              />
            </div>
          )}
          {currentTask.skippedPruneReason && (
            <div className={WARNING_BANNER}>
              ⚠ {currentTask.skippedPruneReason}
            </div>
          )}
          {currentTask.errors && currentTask.errors.length > 0 && (
            <ErrorList
              errors={currentTask.errors}
              expanded={activeErrorsOpen}
              onToggle={onToggleActiveErrors}
              listRef={activeErrorBoxRef}
            />
          )}
          <div className="flex items-center flex-wrap gap-2">
            <button
              type="button"
              className={BTN_SECONDARY}
              onClick={onViewProgress}
            >
              查看进度
            </button>
            <button
              type="button"
              className={BTN_DANGER}
              disabled={abortingTaskId === currentTask.taskId}
              onClick={onAbortTask}
            >
              {abortingTaskId === currentTask.taskId ? '中止中...' : '中止'}
            </button>
          </div>
        </div>
      )}
    </>
  )
}

interface TaskLogPanelProps {
  logs: TaskLogEntry[]
  sseState: SseState
  logBoxRef: React.RefObject<HTMLDivElement | null>
}

export const TaskLogPanel: React.FC<TaskLogPanelProps> = ({ logs, sseState, logBoxRef }) => (
  <div className="border border-border rounded-[var(--radius-sm)] bg-[#12151c] text-[#e6edf3] overflow-hidden">
    <div className="flex items-center justify-between px-[10px] py-1.5 text-[11px] bg-[#0b0d12] border-b border-[#262c38]">
      <span
        className={
          sseState === 'connected' ? 'text-[#34c77b] font-semibold' : 'text-[#f5a623] font-semibold'
        }
      >
        {SSE_STATE_LABEL[sseState]}
      </span>
      <span className="text-[#8b949e]">{logs.length} 条</span>
    </div>
    <div
      className="max-h-[180px] overflow-y-auto px-[10px] py-2 font-mono text-[11px] leading-[1.5]"
      ref={logBoxRef}
    >
      {logs.length === 0 ? (
        <div className="text-[#8b949e]">暂无任务日志</div>
      ) : (
        logs.map((entry) => (
          <div key={entry.id} className={cls('whitespace-pre-wrap break-all', logLevelClass(entry.level))}>
            <span className="text-[#8b949e]">
              [{formatLogTime(entry.ts)}] [{TASK_KIND_LABEL[entry.kind] || entry.kind}] [{TASK_PHASE_LABEL[entry.phase] || entry.phase}]
            </span>{' '}
            <span>{entry.message}</span>
            {entry.path && <span className="text-[#79c0ff]"> ({entry.path})</span>}
          </div>
        ))
      )}
    </div>
  </div>
)
