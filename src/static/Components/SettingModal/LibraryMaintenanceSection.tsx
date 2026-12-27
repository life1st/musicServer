import * as React from 'react'
import cls from 'classnames'
import type { LibraryTask, TaskKind, TaskLogEntry } from '../../API'
import type { SseState } from '../../model/settings'
import { TaskLogPanel, TaskStatusCards } from './TaskMonitorPanel'

const BTN_PRIMARY =
  'border-0 rounded-[var(--radius-sm)] bg-accent text-white text-[13px] font-medium px-[14px] py-[7px] cursor-pointer transition-[opacity,transform] duration-150 hover:enabled:opacity-90 active:enabled:scale-[0.98] disabled:opacity-55 disabled:cursor-not-allowed'
const BTN_SECONDARY =
  'border border-border rounded-[var(--radius-sm)] bg-surface-elevated text-text text-[13px] font-medium px-3 py-1.5 cursor-pointer transition-[border-color,background-color,color] duration-150 hover:enabled:border-accent hover:enabled:text-accent disabled:opacity-55 disabled:cursor-not-allowed'
const ROW_CLS =
  'flex items-center justify-between gap-3 px-[14px] py-3 border-b border-border last:border-b-0'
const ROW_INFO_CLS = 'flex-1 min-w-0 flex flex-col gap-0.5'
const ROW_LABEL_CLS = 'text-[14px] font-medium text-text'
const ROW_DESC_CLS = 'text-[12px] text-text-secondary leading-[1.4]'

const getDestructiveActionLabel = (
  kind: 'sync' | 'prune',
  previewingKind: 'sync' | 'prune' | null,
  currentTaskKind: TaskKind | undefined,
  submittingKind: TaskKind | null,
  runningLabel: string,
  idleLabel: string,
): string => {
  if (previewingKind === kind) return '预检中...'
  if (currentTaskKind === kind || submittingKind === kind) return runningLabel
  return idleLabel
}

interface LibraryMaintenanceSectionProps {
  currentTask: LibraryTask | null
  lastTask: LibraryTask | null
  logs: TaskLogEntry[]
  sseState: SseState
  logsOpen: boolean
  advancedOpen: boolean
  activeErrorsOpen: boolean
  lastErrorsOpen: boolean
  previewingKind: 'sync' | 'prune' | null
  submittingKind: TaskKind | null
  abortingTaskId: string | null
  isMaintenanceBusy: boolean
  logBoxRef: React.RefObject<HTMLDivElement | null>
  activeErrorBoxRef: React.RefObject<HTMLDivElement | null>
  lastErrorBoxRef: React.RefObject<HTMLDivElement | null>
  onToggleLogs: () => void
  onToggleAdvanced: () => void
  onToggleActiveErrors: () => void
  onToggleLastErrors: () => void
  onViewProgress: () => void
  onAbortTask: () => void
  onScanLibrary: () => void
  onFullSync: () => void
  onPruneLibrary: () => void
  onRebuildAlbums: () => void
  onRebuildArtists: () => void
  onFetchAlbumCovers: () => void
  onFetchArtistCovers: () => void
  fetchingAlbumCovers: boolean
  fetchingArtistCovers: boolean
  onOpenSemantics: () => void
}

export const LibraryMaintenanceSection: React.FC<LibraryMaintenanceSectionProps> = ({
  currentTask,
  lastTask,
  logs,
  sseState,
  logsOpen,
  advancedOpen,
  activeErrorsOpen,
  lastErrorsOpen,
  previewingKind,
  submittingKind,
  abortingTaskId,
  isMaintenanceBusy,
  logBoxRef,
  activeErrorBoxRef,
  lastErrorBoxRef,
  onToggleLogs,
  onToggleAdvanced,
  onToggleActiveErrors,
  onToggleLastErrors,
  onViewProgress,
  onAbortTask,
  onScanLibrary,
  onFullSync,
  onPruneLibrary,
  onRebuildAlbums,
  onRebuildArtists,
  onFetchAlbumCovers,
  onFetchArtistCovers,
  fetchingAlbumCovers,
  fetchingArtistCovers,
  onOpenSemantics,
}) => (
  <section className="flex flex-col gap-2">
    <div className="text-[12px] font-semibold text-text-muted px-1 tracking-[0.02em]">曲库与索引维护</div>
    <div className="bg-surface border border-border rounded-[var(--radius-md)] overflow-hidden">
      <div className="flex flex-col gap-[10px] px-[14px] py-3 border-b border-border last:border-b-0">
        <div className={ROW_INFO_CLS}>
          <span className={ROW_LABEL_CLS}>扫描曲库</span>
          {!currentTask && !lastTask && (
            <span className={ROW_DESC_CLS}>增量扫描音乐目录并更新元信息</span>
          )}
        </div>

        <TaskStatusCards
          currentTask={currentTask}
          lastTask={lastTask}
          activeErrorsOpen={activeErrorsOpen}
          lastErrorsOpen={lastErrorsOpen}
          abortingTaskId={abortingTaskId}
          activeErrorBoxRef={activeErrorBoxRef}
          lastErrorBoxRef={lastErrorBoxRef}
          onToggleActiveErrors={onToggleActiveErrors}
          onToggleLastErrors={onToggleLastErrors}
          onViewProgress={onViewProgress}
          onAbortTask={onAbortTask}
        />

        <div className="flex items-center flex-wrap gap-2">
          <button
            type="button"
            className={BTN_PRIMARY}
            disabled={isMaintenanceBusy}
            onClick={onScanLibrary}
          >
            {currentTask?.kind === 'scan' || submittingKind === 'scan' ? '扫描中...' : '扫描新增与变更'}
          </button>
          <button
            type="button"
            className={BTN_SECONDARY}
            disabled={isMaintenanceBusy}
            onClick={onFullSync}
          >
            {getDestructiveActionLabel('sync', previewingKind, currentTask?.kind, submittingKind, '同步中...', '完整同步')}
          </button>
          <button type="button" className={BTN_SECONDARY} onClick={onToggleLogs}>
            {logsOpen ? '收起日志' : `实时日志 (${logs.length})`}
          </button>
        </div>

        {logsOpen && <TaskLogPanel logs={logs} sseState={sseState} logBoxRef={logBoxRef} />}
      </div>

      <button
        type="button"
        className="w-full border-0 bg-transparent px-[14px] py-[11px] flex items-center gap-1.5 cursor-pointer text-text-secondary text-[13px] font-medium text-left transition-colors duration-150 hover:bg-surface-elevated hover:text-text"
        aria-expanded={advancedOpen}
        onClick={onToggleAdvanced}
      >
        <span
          className={cls(
            'inline-flex items-center justify-center text-[11px] leading-none transition-transform duration-150',
            advancedOpen && 'rotate-90'
          )}
        >
          ▸
        </span>
        <span className="flex-1">高级维护</span>
      </button>

      {advancedOpen && (
        <div className="border-t border-border">
          <div className={ROW_CLS}>
            <div className={ROW_INFO_CLS}>
              <span className={ROW_LABEL_CLS}>仅清理失效记录</span>
              <span className={ROW_DESC_CLS}>
                移除磁盘上已不存在的歌曲记录（不扫描新增文件）
              </span>
            </div>
            <button
              type="button"
              className={BTN_SECONDARY}
              disabled={isMaintenanceBusy}
              onClick={onPruneLibrary}
            >
              {getDestructiveActionLabel('prune', previewingKind, currentTask?.kind, submittingKind, '清理中...', '仅清理失效记录')}
            </button>
          </div>

          <div className={ROW_CLS}>
            <div className={ROW_INFO_CLS}>
              <span className={ROW_LABEL_CLS}>重建专辑索引</span>
              <span className={ROW_DESC_CLS}>从现有曲库重新聚合专辑信息与封面</span>
            </div>
            <button
              type="button"
              className={BTN_SECONDARY}
              disabled={isMaintenanceBusy}
              onClick={onRebuildAlbums}
            >
              {currentTask?.kind === 'rebuild_albums' || submittingKind === 'rebuild_albums'
                ? '重建中...'
                : '执行重建'}
            </button>
          </div>

          <div className={ROW_CLS}>
            <div className={ROW_INFO_CLS}>
              <span className={ROW_LABEL_CLS}>重建歌手索引</span>
              <span className={ROW_DESC_CLS}>重新提取歌手列表并在后台刮削缺失头像</span>
            </div>
            <button
              type="button"
              className={BTN_SECONDARY}
              disabled={isMaintenanceBusy}
              onClick={onRebuildArtists}
            >
              {currentTask?.kind === 'rebuild_artists' || submittingKind === 'rebuild_artists'
                ? '重建中...'
                : '执行重建'}
            </button>
          </div>

          <div className={ROW_CLS}>
            <div className={ROW_INFO_CLS}>
              <span className={ROW_LABEL_CLS}>批量补全缺失封面</span>
              <span className={ROW_DESC_CLS}>后台并发抓取缺失的专辑封面或歌手头像（不阻塞扫描）</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                className={BTN_SECONDARY}
                disabled={fetchingAlbumCovers}
                onClick={onFetchAlbumCovers}
              >
                {fetchingAlbumCovers ? '提交中...' : '专辑封面'}
              </button>
              <button
                type="button"
                className={BTN_SECONDARY}
                disabled={fetchingArtistCovers}
                onClick={onFetchArtistCovers}
              >
                {fetchingArtistCovers ? '提交中...' : '歌手头像'}
              </button>
            </div>
          </div>

          <div className={ROW_CLS}>
            <div className={ROW_INFO_CLS}>
              <span className={ROW_LABEL_CLS}>语义标签维护</span>
              <span className={ROW_DESC_CLS}>查看并人工校对曲库风格、情绪与场景语义标签</span>
            </div>
            <button
              type="button"
              className={BTN_SECONDARY}
              onClick={onOpenSemantics}
            >
              前往维护
            </button>
          </div>
        </div>
      )}
    </div>
  </section>
)
