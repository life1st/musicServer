import * as React from 'react'
import cls from 'classnames'
import { Svg } from '../../Components/Svg'
import type {
  SemanticItemStatus,
  SemanticTaxonomy,
  SemanticTrackItem,
} from '../../API/semanticsApi'
import * as style from '../SemanticsMaintenance.module.less'

const icEdit = require('../../imgs/ic-edit.svg')
const icCd = require('../../imgs/ic-cd.svg')

function renderStatusBadge(status: SemanticItemStatus, confidence?: number) {
  switch (status) {
    case 'untagged':
      return <span className={`${style.badge} ${style.badgeUntagged}`}>无标签</span>
    case 'low_confidence':
      return (
        <span className={`${style.badge} ${style.badgeLow}`}>
          低置信度 {confidence !== undefined ? confidence.toFixed(2) : ''}
        </span>
      )
    case 'stale':
      return <span className={`${style.badge} ${style.badgeStale}`}>需更新</span>
    case 'manual':
      return <span className={`${style.badge} ${style.badgeManual}`}>人工锁定</span>
    default:
      return <span className={`${style.badge} ${style.badgeOk}`}>已就绪</span>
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
        <div className={style.emptyText}>加载中...</div>
      ) : items.length === 0 ? (
        <div className={style.emptyText}>当前筛选条件下没有需要处理的曲目</div>
      ) : (
        <div className={style.list}>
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
                className={cls(style.rowCard, isPlaying && style.rowCardActive)}
              >
                <div className={style.rowHeader} onClick={() => onPlayItem(idx)}>
                  <div className={style.rowMain}>
                    <div className={cls(style.rowTitle, isPlaying && style.rowTitleActive)}>
                      {item.music.title || '未命名歌曲'}
                    </div>
                    <div className={style.rowMeta}>
                      {item.music.artist || '未知歌手'}
                      {item.music.album ? ` · ${item.music.album}` : ''}
                      {item.music.genre ? ` · ID3: ${item.music.genre}` : ''}
                      {genreLabel ? ` · 语义: ${genreLabel}` : ''}
                    </div>
                  </div>
                  <div className={style.rowRight}>
                    {isPlaying ? <Svg src={icCd} className={style.icPlaying} /> : null}
                    {renderStatusBadge(item.status, sem?.confidence)}
                    <button
                      type="button"
                      className={style.iconBtn}
                      title="编辑歌曲信息"
                      aria-label="编辑歌曲信息"
                      onClick={(e) => onEditMetadata(e, item.music.id)}
                    >
                      <Svg src={icEdit} className={style.icEdit} />
                    </button>
                    <button
                      type="button"
                      className={style.editTagBtn}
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
        <div className={style.pagination}>
          <button
            type="button"
            className={style.secondaryBtn}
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
            className={style.secondaryBtn}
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
