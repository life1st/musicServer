import * as React from 'react'
import axios from 'axios'
import cls from 'classnames'
import ArtistAvatar from './ArtistAvatar'
import { toast } from './ModalBox/Toast'
import {
  filterAndRankMergeTargets,
  formatWebMergeError,
  isSameWebArtist,
  type WebArtistItem,
} from '../utils/artistHelpers'

const { useEffect, useMemo, useState } = React

interface ArtistMergeModalProps {
  visible: boolean;
  sourceArtist: WebArtistItem | null;
  onClose: () => void;
  onMerged: (target: WebArtistItem, accepted: boolean) => void;
}

const ArtistMergeModal = ({
  visible,
  sourceArtist,
  onClose,
  onMerged,
}: ArtistMergeModalProps) => {
  const [artists, setArtists] = useState<WebArtistItem[]>([])
  const [loading, setLoading] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<WebArtistItem | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!visible) return
    setQuery('')
    setSelected(null)
    setLoading(true)
    axios
      .get('/api/artists?sortBy=songCount')
      .then(resp => {
        if (resp.status === 200 && Array.isArray(resp.data)) {
          setArtists(resp.data)
        }
      })
      .catch(() => {
        setArtists([])
      })
      .finally(() => {
        setLoading(false)
      })
  }, [visible])

  useEffect(() => {
    if (!visible) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visible, submitting, onClose])

  const candidates = useMemo(() => {
    if (!sourceArtist) return []
    return filterAndRankMergeTargets(artists, sourceArtist, query)
  }, [artists, sourceArtist, query])

  if (!visible || !sourceArtist) return null

  const canConfirm = Boolean(selected && !submitting)

  const handleConfirm = async () => {
    if (!selected || submitting) return
    const sourceId = sourceArtist.artistId || sourceArtist.name
    const targetId = selected.artistId || selected.name
    setSubmitting(true)
    try {
      const resp = await axios.post('/api/artists/merge', {
        source: sourceId,
        target: targetId,
      })
      if (resp.data?.status && resp.data?.target) {
        onClose()
        onMerged(resp.data.target, Boolean(resp.data.accepted))
      } else {
        toast({ text: formatWebMergeError(resp.status, resp.data), type: 'error' })
      }
    } catch (err: any) {
      toast({
        text: formatWebMergeError(err?.response?.status, err?.response?.data),
        type: 'error',
      })
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[1100] bg-overlay backdrop-blur-[3px] flex items-end sm:items-center justify-center p-0 sm:p-4 box-border"
      onClick={() => {
        if (!submitting) onClose()
      }}
    >
      <div
        className="w-full sm:max-w-[460px] max-h-[82vh] flex flex-col rounded-t-[var(--radius-lg)] sm:rounded-[var(--radius-lg)] bg-surface border border-border shadow-[var(--shadow-lg)] overflow-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3.5 border-b border-border shrink-0">
          <div className="min-w-0 flex-1">
            <p className="text-[15px] font-semibold text-text leading-tight">合并歌手</p>
            <p className="text-xs text-text-muted mt-0.5 truncate">
              将「{sourceArtist.name}」合并到目标歌手
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!canConfirm}
              onClick={() => void handleConfirm()}
              title="确认合并"
              aria-label="确认合并"
              className={cls(
                'w-8 h-8 rounded-full border-none inline-flex items-center justify-center transition-all duration-150',
                canConfirm || submitting
                  ? 'bg-success text-white cursor-pointer hover:opacity-90'
                  : 'bg-surface-elevated text-text-muted opacity-50 cursor-not-allowed',
              )}
            >
              {submitting ? (
                <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                  <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
                </svg>
              ) : (
                <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              )}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              title="关闭"
              aria-label="关闭"
              className="w-8 h-8 rounded-full border-none bg-transparent text-text-secondary inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-surface-elevated hover:text-text disabled:opacity-40"
            >
              <svg className="w-[18px] h-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
        </div>

        {/* Search */}
        <div className="px-4 py-2.5 border-b border-border shrink-0">
          <input
            type="text"
            value={query}
            disabled={submitting}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜索目标歌手名称、拼音或别名..."
            autoFocus
            className="w-full h-9 px-3 rounded-[var(--radius-sm)] border border-border bg-surface-elevated text-[13px] text-text outline-none placeholder:text-text-muted focus:border-accent"
          />
        </div>

        {/* Candidate List */}
        <div className="flex-1 min-h-[220px] max-h-[420px] overflow-y-auto py-1">
          {loading ? (
            <div className="py-10 text-center text-xs text-text-muted">加载歌手列表中...</div>
          ) : candidates.length === 0 ? (
            <div className="py-10 text-center text-xs text-text-muted">
              {query.trim() ? '未找到匹配的目标歌手' : '暂无其他可合并的目标歌手'}
            </div>
          ) : (
            candidates.map(({ artist, similar }) => {
              const isSelected = Boolean(selected && isSameWebArtist(selected, artist))
              return (
                <div
                  key={artist.artistId || artist.name}
                  onClick={() => {
                    if (submitting) return
                    setSelected(prev => (prev && isSameWebArtist(prev, artist) ? null : artist))
                  }}
                  className={cls(
                    'flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors duration-120',
                    isSelected ? 'bg-surface-elevated' : 'hover:bg-surface-elevated/60',
                  )}
                >
                  <ArtistAvatar
                    artist={artist}
                    className="w-10 h-10"
                    monogramTextClass="text-sm"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-sm font-medium text-text truncate">{artist.name}</span>
                      {similar ? (
                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-accent-soft text-accent shrink-0">
                          相似
                        </span>
                      ) : null}
                    </div>
                    <p className="text-xs text-text-muted truncate mt-0.5">
                      {artist.songCount ?? 0} 首歌曲
                      {(artist.albumCount ?? 0) > 0 ? ` · ${artist.albumCount} 张专辑` : ''}
                      {artist.aliases && artist.aliases.length > 0
                        ? ` · 别名：${artist.aliases.join(' / ')}`
                        : ''}
                    </p>
                  </div>
                  <div className="w-6 flex items-center justify-center shrink-0">
                    {isSelected ? (
                      <svg className="w-5 h-5 text-success" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
                      </svg>
                    ) : null}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

export default ArtistMergeModal
