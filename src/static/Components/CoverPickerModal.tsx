import * as React from 'react'
import { createPortal } from 'react-dom'
import {
  applyAlbumCoverApi,
  applyArtistCoverApi,
  searchAlbumCoverCandidatesApi,
  searchArtistCoverCandidatesApi,
  uploadCoverFileApi,
  type CoverCandidate,
  type CoverProviderName,
} from '../API/coverApi'
import { toast } from './ModalBox/Toast'

const { useState, useEffect, useCallback, useRef } = React

const PROVIDER_LABEL: Record<CoverProviderName, string> = {
  netease: '网易云',
  itunes: 'iTunes',
  deezer: 'Deezer',
}

interface CoverPickerModalProps {
  open: boolean;
  mode: 'album' | 'artist';
  targetId: string;
  initialQuery: string;
  initialArtist?: string;
  onClose: () => void;
  onApplied: (updated: any) => void;
}

const CoverPickerModal: React.FC<CoverPickerModalProps> = ({
  open,
  mode,
  targetId,
  initialQuery,
  initialArtist = '',
  onClose,
  onApplied,
}) => {
  const [query, setQuery] = useState(initialQuery)
  const [artistQuery, setArtistQuery] = useState(initialArtist)
  const [candidates, setCandidates] = useState<CoverCandidate[]>([])
  const [searching, setSearching] = useState(false)
  const [applyingId, setApplyingId] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [searchedOnce, setSearchedOnce] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const runSearch = useCallback(async (q: string, artist: string) => {
    const trimmed = q.trim()
    if (!targetId || !trimmed) return
    setSearching(true)
    try {
      if (mode === 'album') {
        const resp = await searchAlbumCoverCandidatesApi(targetId, {
          q: trimmed,
          artist: artist.trim() || undefined,
        })
        setCandidates(Array.isArray(resp.data?.candidates) ? resp.data.candidates : [])
      } else {
        const resp = await searchArtistCoverCandidatesApi(targetId, { q: trimmed })
        setCandidates(Array.isArray(resp.data?.candidates) ? resp.data.candidates : [])
      }
      setSearchedOnce(true)
    } catch {
      toast({ text: '搜索候选封面失败', type: 'error' })
    } finally {
      setSearching(false)
    }
  }, [mode, targetId])

  useEffect(() => {
    if (!open) return
    setQuery(initialQuery)
    setArtistQuery(initialArtist)
    setCandidates([])
    setSearchedOnce(false)
    if (initialQuery.trim()) {
      void runSearch(initialQuery, initialArtist)
    }
  }, [open, initialQuery, initialArtist, runSearch])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !applyingId && !uploading) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, applyingId, uploading, onClose])

  const handleApplyCandidate = async (candidate: CoverCandidate) => {
    if (applyingId || uploading) return
    setApplyingId(candidate.id)
    try {
      if (mode === 'album') {
        const resp = await applyAlbumCoverApi(targetId, { imageUrl: candidate.imageUrl })
        if (resp.data?.status) {
          toast({ text: '专辑封面已更新' })
          onApplied(resp.data.album)
          onClose()
        } else {
          toast({ text: resp.data?.error || '应用封面失败', type: 'error' })
        }
      } else {
        const resp = await applyArtistCoverApi(targetId, { imageUrl: candidate.imageUrl })
        if (resp.data?.status) {
          toast({ text: '歌手头像已更新' })
          onApplied(resp.data.artist)
          onClose()
        } else {
          toast({ text: resp.data?.error || '应用封面失败', type: 'error' })
        }
      }
    } catch {
      toast({ text: '应用封面失败', type: 'error' })
    } finally {
      setApplyingId(null)
    }
  }

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file || uploading || applyingId) return
    setUploading(true)
    try {
      const uploadResp = await uploadCoverFileApi(file)
      const filename = uploadResp.data?.filename
      if (!uploadResp.data?.success || !filename) {
        toast({ text: uploadResp.data?.msg || '上传图片失败', type: 'error' })
        return
      }
      if (mode === 'album') {
        const applyResp = await applyAlbumCoverApi(targetId, { covername: filename })
        if (applyResp.data?.status) {
          toast({ text: '专辑封面已上传并更新' })
          onApplied(applyResp.data.album)
          onClose()
        } else {
          toast({ text: applyResp.data?.error || '保存上传封面失败', type: 'error' })
        }
      } else {
        const applyResp = await applyArtistCoverApi(targetId, { covername: filename })
        if (applyResp.data?.status) {
          toast({ text: '歌手头像已上传并更新' })
          onApplied(applyResp.data.artist)
          onClose()
        } else {
          toast({ text: applyResp.data?.error || '保存上传封面失败', type: 'error' })
        }
      }
    } catch {
      toast({ text: '上传封面失败', type: 'error' })
    } finally {
      setUploading(false)
    }
  }

  if (!open || typeof document === 'undefined') return null

  const busy = Boolean(applyingId || uploading)
  const titleText = mode === 'album' ? '更换专辑封面' : '更换歌手头像'

  return createPortal(
    <div
      className="fixed inset-0 z-[1050] bg-overlay flex items-center justify-center p-4 box-border backdrop-blur-[4px]"
      role="dialog"
      aria-modal="true"
      aria-label={titleText}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose()
      }}
    >
      <div className="w-full max-w-[680px] max-h-[min(86vh,760px)] bg-bg text-text border border-border rounded-[var(--radius-lg)] shadow-[var(--shadow-lg)] flex flex-col overflow-hidden">
        <div className="flex items-center justify-between px-[18px] py-[14px] bg-surface border-b border-border shrink-0">
          <h2 className="text-[16px] font-semibold text-text m-0">{titleText}</h2>
          <button
            type="button"
            disabled={busy}
            className="w-8 h-8 rounded-[var(--radius-pill)] border-0 bg-transparent text-text-secondary inline-flex items-center justify-center cursor-pointer text-[18px] leading-none hover:bg-surface-elevated hover:text-text disabled:opacity-50"
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <form
          className="px-[18px] py-3 bg-surface border-b border-border flex flex-wrap items-center gap-2 shrink-0"
          onSubmit={(e) => {
            e.preventDefault()
            void runSearch(query, artistQuery)
          }}
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={mode === 'album' ? '专辑名' : '歌手名'}
            className="flex-1 min-w-[160px] h-9 px-3 rounded-[var(--radius-sm)] border border-border bg-surface-elevated text-text text-sm outline-none focus:border-accent"
          />
          {mode === 'album' && (
            <input
              type="text"
              value={artistQuery}
              onChange={(e) => setArtistQuery(e.target.value)}
              placeholder="歌手（可选）"
              className="w-[150px] h-9 px-3 rounded-[var(--radius-sm)] border border-border bg-surface-elevated text-text text-sm outline-none focus:border-accent"
            />
          )}
          <button
            type="submit"
            disabled={searching || busy || !query.trim()}
            className="h-9 px-4 border-0 rounded-[var(--radius-sm)] bg-accent text-white text-sm font-medium cursor-pointer hover:enabled:opacity-90 disabled:opacity-50"
          >
            {searching ? '搜索中...' : '搜索'}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => void handleFileChange(e)}
          />
          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-3 border border-border rounded-[var(--radius-sm)] bg-surface-elevated text-text text-sm font-medium cursor-pointer hover:enabled:border-accent hover:enabled:text-accent disabled:opacity-50"
          >
            {uploading ? '上传中...' : '本地上传'}
          </button>
        </form>

        <div className="flex-1 overflow-y-auto p-4">
          {searching && candidates.length === 0 ? (
            <div className="py-12 text-center text-sm text-text-muted">正在从多源搜索候选封面...</div>
          ) : null}

          {!searching && searchedOnce && candidates.length === 0 ? (
            <div className="py-12 text-center text-sm text-text-muted">
              未找到匹配封面，可尝试修改关键词重新搜索或点击「本地上传」
            </div>
          ) : null}

          {candidates.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {candidates.map((cand) => {
                const isApplying = applyingId === cand.id
                const dimText = cand.width && cand.height ? `${cand.width}×${cand.height}` : ''
                return (
                  <button
                    key={cand.id}
                    type="button"
                    disabled={busy}
                    onClick={() => void handleApplyCandidate(cand)}
                    className="group text-left p-2 rounded-[var(--radius-md)] border border-border bg-surface hover:enabled:border-accent hover:enabled:shadow-[var(--shadow-sm)] cursor-pointer transition-all flex flex-col gap-1.5 disabled:opacity-60"
                  >
                    <div className="relative w-full aspect-square rounded-[var(--radius-sm)] overflow-hidden bg-surface-elevated">
                      <img
                        src={cand.previewUrl || cand.imageUrl}
                        alt={cand.title}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[11px] font-medium">
                        {PROVIDER_LABEL[cand.provider]}
                      </span>
                      {dimText && (
                        <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px]">
                          {dimText}
                        </span>
                      )}
                      {isApplying && (
                        <div className="absolute inset-0 bg-black/55 flex items-center justify-center text-white text-xs font-medium">
                          应用中...
                        </div>
                      )}
                    </div>
                    <p className="text-xs font-medium text-text m-0 truncate w-full">{cand.title}</p>
                    {cand.subtitle && (
                      <p className="text-[11px] text-text-muted m-0 truncate w-full">{cand.subtitle}</p>
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

export default CoverPickerModal
