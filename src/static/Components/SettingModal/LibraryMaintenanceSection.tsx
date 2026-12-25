import * as React from 'react'
import cls from 'classnames'
import * as style from './SettingModal.module.less'
import type { LibraryTask, TaskKind, TaskLogEntry } from '../../API'
import type { SseState } from '../../model/settings'
import { TaskLogPanel, TaskStatusCards } from './TaskMonitorPanel'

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
  onOpenSemantics,
}) => (
  <section className={style.section}>
    <div className={style.sectionTitle}>曲库与索引维护</div>
    <div className={style.card}>
      <div className={style.rowColumn}>
        <div className={style.rowInfo}>
          <span className={style.rowLabel}>扫描曲库</span>
          {!currentTask && !lastTask && (
            <span className={style.rowDesc}>增量扫描音乐目录并更新元信息</span>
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

        <div className={style.btnRow}>
          <button
            type="button"
            className={style.btnPrimary}
            disabled={isMaintenanceBusy}
            onClick={onScanLibrary}
          >
            {currentTask?.kind === 'scan' || submittingKind === 'scan' ? '扫描中...' : '扫描新增与变更'}
          </button>
          <button
            type="button"
            className={style.btnSecondary}
            disabled={isMaintenanceBusy}
            onClick={onFullSync}
          >
            {previewingKind === 'sync'
              ? '预检中...'
              : currentTask?.kind === 'sync' || submittingKind === 'sync'
                ? '同步中...'
                : '完整同步'}
          </button>
          <button type="button" className={style.btnSecondary} onClick={onToggleLogs}>
            {logsOpen ? '收起日志' : `实时日志 (${logs.length})`}
          </button>
        </div>

        {logsOpen && <TaskLogPanel logs={logs} sseState={sseState} logBoxRef={logBoxRef} />}
      </div>

      <button
        type="button"
        className={style.collapseToggle}
        aria-expanded={advancedOpen}
        onClick={onToggleAdvanced}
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
              onClick={onPruneLibrary}
            >
              {previewingKind === 'prune'
                ? '预检中...'
                : currentTask?.kind === 'prune' || submittingKind === 'prune'
                  ? '清理中...'
                  : '仅清理失效记录'}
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
              onClick={onRebuildAlbums}
            >
              {currentTask?.kind === 'rebuild_albums' || submittingKind === 'rebuild_albums'
                ? '重建中...'
                : '执行重建'}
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
              onClick={onRebuildArtists}
            >
              {currentTask?.kind === 'rebuild_artists' || submittingKind === 'rebuild_artists'
                ? '重建中...'
                : '执行重建'}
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
