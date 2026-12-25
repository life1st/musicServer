import * as React from 'react'
import cls from 'classnames'
import * as style from './SettingModal.module.less'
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
  if (level === 'error') return style.logError
  if (level === 'warn') return style.logWarn
  return style.logInfo
}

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
      className={style.errorToggleBtn}
      aria-expanded={expanded}
      onClick={onToggle}
    >
      {expanded ? `收起失败（${errors.length}）` : `查看失败（${errors.length}）`}
    </button>
    {expanded && (
      <div className={style.errorList} ref={listRef}>
        {errors.map((item, idx) => (
          <div key={`${item.path}-${idx}`} className={style.errorItem}>
            <span className={style.errorPath} title={item.path}>
              {formatTrimmedPath(item.path)}
            </span>
            <span className={style.errorMsg}>{item.error}</span>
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
  const lastDurationMs = lastTask
    ? Number(
        lastTask.summary?.durationMs ??
          (lastTask.finishedAt ? lastTask.finishedAt - lastTask.startedAt : 0)
      )
    : 0
  const lastMetrics = lastTask ? getTaskMetrics(lastTask) : []
  const lastStateClass =
    lastTask?.state === 'failed'
      ? style.stateFailed
      : lastTask?.state === 'aborted'
        ? style.stateAborted
        : style.stateDone

  return (
    <>
      {!currentTask && lastTask && (
        <div className={style.lastTaskCard}>
          <div className={style.lastTaskHeader}>
            <div className={style.lastTaskTitleGroup}>
              <span className={style.lastTaskKind}>
                {TASK_KIND_LABEL[lastTask.kind] || lastTask.kind}
              </span>
              <span className={style.triggerBadge}>
                {TASK_TRIGGER_LABEL[lastTask.trigger] || lastTask.trigger}
              </span>
            </div>
            <span className={cls(style.stateBadge, lastStateClass)}>
              {TASK_STATE_LABEL[lastTask.state] || lastTask.state}
            </span>
          </div>
          <div className={style.lastTaskMeta}>
            {lastFinishedAt !== null && (
              <span title={new Date(lastFinishedAt).toLocaleString()}>
                结束于 {formatFinishedTime(lastFinishedAt)}
              </span>
            )}
            <span>耗时 {formatDuration(lastDurationMs)}</span>
          </div>
          <div className={style.metricsRow}>
            {lastMetrics.map((m) => (
              <span key={m.label} className={style.metricChip}>
                <span>{m.label}</span>
                <span
                  className={cls(
                    style.metricValue,
                    m.tone === 'danger' && style.metricValueDanger
                  )}
                >
                  {m.value}
                </span>
              </span>
            ))}
          </div>
          {lastTask.skippedPruneReason && (
            <div className={style.warningBanner}>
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
          {currentTask.skippedPruneReason && (
            <div className={style.warningBanner}>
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
          <div className={style.btnRow}>
            <button
              type="button"
              className={style.btnSecondary}
              onClick={onViewProgress}
            >
              查看进度
            </button>
            <button
              type="button"
              className={style.btnDanger}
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
  <div className={style.logContainer}>
    <div className={style.logHeader}>
      <span className={sseState === 'connected' ? style.sseConnected : style.sseReconnecting}>
        {SSE_STATE_LABEL[sseState]}
      </span>
      <span className={style.logCount}>{logs.length} 条</span>
    </div>
    <div className={style.logPanel} ref={logBoxRef}>
      {logs.length === 0 ? (
        <div className={style.logEmpty}>暂无任务日志</div>
      ) : (
        logs.map((entry) => (
          <div key={entry.id} className={cls(style.logLine, logLevelClass(entry.level))}>
            <span className={style.logMeta}>
              [{formatLogTime(entry.ts)}] [{TASK_KIND_LABEL[entry.kind] || entry.kind}] [{TASK_PHASE_LABEL[entry.phase] || entry.phase}]
            </span>{' '}
            <span>{entry.message}</span>
            {entry.path && <span className={style.logPath}> ({entry.path})</span>}
          </div>
        ))
      )}
    </div>
  </div>
)
