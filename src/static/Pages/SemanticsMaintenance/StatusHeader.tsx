import * as React from 'react'
import type {
  AutoTagJobStatus,
  SemanticFilterStatus,
  SemanticStatsResponse,
} from '../../API/semanticsApi'
import { FILTER_TABS } from './helpers'
import * as style from '../SemanticsMaintenance.module.less'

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
        <div className={style.statsGrid}>
          <div className={style.statCard}>
            <div className={style.statLabel}>待补齐（真实缺失）</div>
            <div className={style.statValue}>{statsData.missingCount}</div>
            <div className={style.statSub}>
              无标签 {statsData.untaggedTracks} · 低置信 {statsData.lowConfidenceTracks} · 需更新{' '}
              {statsData.staleTracks}
            </div>
          </div>
          <div className={style.statCard}>
            <div className={style.statLabel}>已人工锁定</div>
            <div className={style.statValue}>{statsData.manualTracks}</div>
            <div className={style.statSub}>批处理默认不覆盖</div>
          </div>
          <div className={style.statCard}>
            <div className={style.statLabel}>语义覆盖率</div>
            <div className={style.statValue}>{coveragePct}%</div>
            <div className={style.statSub}>
              {statsData.upToDateTracks} / {statsData.totalTracks} 首就绪
            </div>
          </div>
        </div>
      )}

      {autoTagStatus && (
        <div className={style.autoTagBar}>
          <div className={style.autoTagInfo}>
            <div className={style.autoTagTitle}>
              AI 语义补齐（无标签 + 需更新）
              {autoTagStatus.model ? ` · ${autoTagStatus.model}` : ''}
            </div>
            <div className={style.autoTagSub}>
              {autoTagStatus.phase === 'running'
                ? autoTagStatus.lastMessage ||
                  `正在处理 ${autoTagStatus.completedBatches} / ${autoTagStatus.totalBatches} 批...`
                : autoTagStatus.lastMessage
                  ? autoTagStatus.lastMessage
                  : autoTagStatus.configured
                    ? '默认仅处理无标签与元数据变更曲目，不覆盖人工锁定标签'
                    : '服务端未配置 LLM_API_KEY，可通过 Agent 手动维护或配置环境变量后使用'}
            </div>
          </div>
          <div className={style.autoTagActions}>
            {autoTagStatus.phase === 'running' ? (
              <button
                type="button"
                className={style.dangerBtnInline}
                onClick={onCancelAutoTag}
              >
                停止打标
              </button>
            ) : (
              <button
                type="button"
                className={style.primaryBtn}
                disabled={triggeringAutoTag}
                onClick={onStartAutoTag}
              >
                {triggeringAutoTag
                  ? '启动中...'
                  : statsData && statsData.untaggedTracks + statsData.staleTracks > 0
                    ? `AI 补齐标签 (${statsData.untaggedTracks + statsData.staleTracks})`
                    : 'AI 补齐标签'}
              </button>
            )}
          </div>
        </div>
      )}

      <div className={style.toolbar}>
        <div className={style.filterTabs}>
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`${style.filterTab} ${
                statusFilter === tab.key ? style.filterTabActive : ''
              }`}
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
          style={{ display: 'flex', gap: 6 }}
        >
          <input
            className={style.searchInput}
            value={searchText}
            onChange={(e) => onSearchTextChange(e.target.value)}
            placeholder="搜索歌名 / 歌手 / 专辑..."
          />
          <button type="submit" className={style.secondaryBtn}>
            筛选
          </button>
        </form>
      </div>
    </>
  )
}
