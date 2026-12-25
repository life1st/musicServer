import * as React from 'react'
import cls from 'classnames'
import { Svg } from '../../Components/Svg'
import type {
  SemanticItemStatus,
  SemanticTaxonomy,
  SemanticTrackItem,
} from '../../API/semanticsApi'

const icEdit = require('../../imgs/ic-edit.svg')
const icCd = require('../../imgs/ic-cd.svg')

const BADGE_BASE = 'text-[11px] px-2 py-0.5 rounded-full font-medium'
const SECONDARY_BTN =
  'border border-border bg-surface-elevated text-text rounded-[8px] px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed'

function renderStatusBadge(status: SemanticItemStatus, confidence?: number) {
  switch (status) {
    case 'untagged':
      return <span className={cls(BADGE_BASE, 'bg-danger-soft text-danger')}>无标签</span>
    case 'low_confidence':
      return (
        <span className={cls(BADGE_BASE, 'bg-warning-soft text-warning')}>
          低置信度 {confidence !== undefined ? confidence.toFixed(2) : ''}
        </span>
      )
    case 'stale':
      return <span className={cls(BADGE_BASE, 'bg-accent-soft text-accent')}>需更新</span>
    case 'manual':
      return <span className={cls(BADGE_BASE, 'bg-success-soft text-success')}>人工锁定</span>
    default:
      return <span className={cls(BADGE_BASE, 'bg-surface-elevated text-text-secondary')}>已就绪</span>
  }
}

interface TrackListPaneProps {
  loading: boolean
  items: SemanticTrackItem[]
  taxonomy: SemanticTaxonomy | null
  curPlayingId?: string
  page: number
  total: number
  limit: number
  onPlayItem: (index: number) => void
  onEditMetadata: (e: React.MouseEvent, musicId: string) => void
  onOpenEditor: (e: React.MouseEvent, item: SemanticTrackItem) => void
  onPageChange: (nextPage: number) => void
}

export const TrackListPane: React.FC<TrackListPaneProps> = ({
  loading,
  items,
  taxonomy,
  curPlayingId,
  page,
  total,
  limit,
  onPlayItem,
  onEditMetadata,
  onOpenEditor,
  onPageChange,
}) => {
  const totalPages = Math.max(1, Math.ceil(total / limit))

  return (
    <>
      {loading ? (
        <div className="text-center py-10 px-4 text-text-muted text-[14px]">加载中...</div>
      ) : items.length === 0 ? (
        <div className="text-center py-10 px-4 text-text-muted text-[14px]">当前筛选条件下没有需要处理的曲目</div>
      ) : (
        <div className="flex flex-col gap-2">
          {items.map((item, idx) => {
            const isPlaying = curPlayingId === item.music.id
            const sem = item.semantics
            const genreLabel =
              sem && taxonomy
                ? taxonomy.primaryGenres.find((g) => g.value === sem.primaryGenre)?.label ??
                  sem.primaryGenre
                : null
            return (
              <div
                key={item.music.id}
                className={cls(
                  'rounded-[12px] overflow-hidden border transition-[background-color,border-color] duration-150',
                  isPlaying
                    ? 'bg-accent-soft border-accent'
                    : 'bg-surface border-border hover:bg-surface-elevated'
                )}
              >
                <div
                  className="flex items-center justify-between gap-3 px-[14px] py-3 cursor-pointer"
                  onClick={() => onPlayItem(idx)}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className={cls(
                        'text-[14px] font-semibold truncate',
                        isPlaying && 'text-accent'
                      )}
                    >
                      {item.music.title || '未命名歌曲'}
                    </div>
                    <div className="text-[12px] text-text-secondary mt-0.5 truncate">
                      {item.music.artist || '未知歌手'}
                      {item.music.album ? ` · ${item.music.album}` : ''}
                      {item.music.genre ? ` · ID3: ${item.music.genre}` : ''}
                      {genreLabel ? ` · 语义: ${genreLabel}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isPlaying ? (
                      <Svg src={icCd} className="w-4 h-4 shrink-0 basis-4 text-accent animate-[spin_3s_linear_infinite]" />
                    ) : null}
                    {renderStatusBadge(item.status, sem?.confidence)}
                    <button
                      type="button"
                      className="w-[30px] h-[30px] p-[5px] box-border border-0 rounded-full bg-transparent text-text-secondary inline-flex items-center justify-center cursor-pointer transition-colors duration-150 hover:bg-accent-soft hover:text-accent"
                      title="编辑歌曲信息"
                      aria-label="编辑歌曲信息"
                      onClick={(e) => onEditMetadata(e, item.music.id)}
                    >
                      <Svg src={icEdit} className="w-[18px] h-[18px] block" />
                    </button>
                    <button
                      type="button"
                      className="border border-border bg-transparent text-text rounded-[8px] px-[10px] py-1 text-[12px] cursor-pointer transition-[border-color,color,background-color] duration-150 hover:border-accent hover:text-accent hover:bg-accent-soft"
                      onClick={(e) => onOpenEditor(e, item)}
                    >
                      编辑
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {total > limit && (
        <div className="flex items-center justify-center gap-3 py-2 text-[13px]">
          <button
            type="button"
            className={SECONDARY_BTN}
            disabled={page <= 1}
            onClick={() => onPageChange(Math.max(1, page - 1))}
          >
            上一页
          </button>
          <span>
            第 {page} / {totalPages} 页（共 {total} 首）
          </span>
          <button
            type="button"
            className={SECONDARY_BTN}
            disabled={page >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          >
            下一页
          </button>
        </div>
      )}
    </>
  )
}
