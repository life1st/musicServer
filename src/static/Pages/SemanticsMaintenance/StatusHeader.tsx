import * as React from 'react'
import cls from 'classnames'
import type {
  AutoTagJobStatus,
  SemanticFilterStatus,
  SemanticStatsResponse,
} from '../../API/semanticsApi'
import { FILTER_TABS } from './helpers'

interface StatusHeaderProps {
  statsData: SemanticStatsResponse['stats'] | null
  autoTagStatus: AutoTagJobStatus | null
  triggeringAutoTag: boolean
  statusFilter: SemanticFilterStatus
  searchText: string
  onSearchTextChange: (value: string) => void
  onSearchSubmit: () => void
  onTabChange: (tab: SemanticFilterStatus) => void
  onStartAutoTag: () => void
  onCancelAutoTag: () => void
}

const getAutoTagStatusDescription = (status: AutoTagJobStatus): string => {
  if (status.phase === 'running') {
    return status.lastMessage || `正在处理 ${status.completedBatches} / ${status.totalBatches} 批...`
  }
  if (status.lastMessage) {
    return status.lastMessage
  }
  if (status.configured) {
    return '默认仅处理无标签与元数据变更曲目，不覆盖人工锁定标签'
  }
  return '服务端未配置 LLM_API_KEY，可通过 Agent 手动维护或配置环境变量后使用'
}

const getAutoTagButtonLabel = (
  triggeringAutoTag: boolean,
  statsData: SemanticStatsResponse['stats'] | null
): string => {
  if (triggeringAutoTag) return '启动中...'
  const pendingCount = statsData ? statsData.untaggedTracks + statsData.staleTracks : 0
  if (pendingCount > 0) return `AI 补齐标签 (${pendingCount})`
  return 'AI 补齐标签'
}

export const StatusHeader: React.FC<StatusHeaderProps> = ({
  statsData,
  autoTagStatus,
  triggeringAutoTag,
  statusFilter,
  searchText,
  onSearchTextChange,
  onSearchSubmit,
  onTabChange,
  onStartAutoTag,
  onCancelAutoTag,
}) => {
  const coveragePct =
    statsData && statsData.totalTracks > 0
      ? ((statsData.upToDateTracks / statsData.totalTracks) * 100).toFixed(1)
      : '0.0'

  return (
    <>
      {statsData && (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-[10px]">
          <div className="bg-surface border border-border rounded-[12px] px-[14px] py-3">
            <div className="text-[12px] text-text-secondary">待补齐（真实缺失）</div>
            <div className="text-[22px] font-bold mt-1 text-text">{statsData.missingCount}</div>
            <div className="text-[11px] text-text-muted mt-0.5">
              无标签 {statsData.untaggedTracks} · 低置信 {statsData.lowConfidenceTracks} · 需更新{' '}
              {statsData.staleTracks}
            </div>
          </div>
          <div className="bg-surface border border-border rounded-[12px] px-[14px] py-3">
            <div className="text-[12px] text-text-secondary">已人工锁定</div>
            <div className="text-[22px] font-bold mt-1 text-text">{statsData.manualTracks}</div>
            <div className="text-[11px] text-text-muted mt-0.5">批处理默认不覆盖</div>
          </div>
          <div className="bg-surface border border-border rounded-[12px] px-[14px] py-3">
            <div className="text-[12px] text-text-secondary">语义覆盖率</div>
            <div className="text-[22px] font-bold mt-1 text-text">{coveragePct}%</div>
            <div className="text-[11px] text-text-muted mt-0.5">
              {statsData.upToDateTracks} / {statsData.totalTracks} 首就绪
            </div>
          </div>
        </div>
      )}

      {autoTagStatus && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-surface border border-border rounded-[12px] px-[14px] py-3">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold text-text">
              AI 语义补齐（无标签 + 需更新）
              {autoTagStatus.model ? ` · ${autoTagStatus.model}` : ''}
            </div>
            <div className="text-[12px] text-text-secondary mt-0.5">
              {getAutoTagStatusDescription(autoTagStatus)}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {autoTagStatus.phase === 'running' ? (
              <button
                type="button"
                className="border border-[rgba(239,68,68,0.45)] bg-danger-soft text-danger rounded-[8px] px-[14px] py-[7px] text-[13px] font-semibold cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                onClick={onCancelAutoTag}
              >
                停止打标
              </button>
            ) : (
              <button
                type="button"
                className="border-0 bg-accent text-white rounded-[8px] px-[14px] py-[7px] text-[13px] font-semibold cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                disabled={triggeringAutoTag}
                onClick={onStartAutoTag}
              >
                {getAutoTagButtonLabel(triggeringAutoTag, statsData)}
              </button>
            )}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-[10px]">
        <div className="flex flex-wrap gap-1.5">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={cls(
                'border rounded-full px-3 py-[5px] text-[12px] cursor-pointer transition-all duration-150',
                statusFilter === tab.key
                  ? 'bg-accent border-accent text-white'
                  : 'bg-transparent border-border text-text'
              )}
              onClick={() => onTabChange(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            onSearchSubmit()
          }}
          className="flex gap-1.5"
        >
          <input
            className="border border-border bg-surface text-text rounded-[8px] px-3 py-1.5 text-[13px] min-w-[210px] outline-none placeholder:text-text-muted focus:border-accent"
            value={searchText}
            onChange={(e) => onSearchTextChange(e.target.value)}
            placeholder="搜索歌名 / 歌手 / 专辑..."
          />
          <button
            type="submit"
            className="border border-border bg-surface-elevated text-text rounded-[8px] px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
          >
            筛选
          </button>
        </form>
      </div>
    </>
  )
}
