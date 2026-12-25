import * as React from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import Navibar from '../../Components/Navibar'
import { toast } from '../../Components/ModalBox/Toast'
import { musicState, playingState } from '../../model/playing'
import { globalData } from '../../model/global'
import { ROUTES } from '../../consts'
import {
  cancelAutoTag,
  deleteTrackSemantics,
  getAutoTagStatus,
  getSemanticsStats,
  getSemanticsTracks,
  saveManualTrackSemantics,
  startAutoTag,
  type AutoTagJobStatus,
  type SemanticFilterStatus,
  type SemanticStatsResponse,
  type SemanticTaxonomy,
  type SemanticTrackItem,
} from '../../API/semanticsApi'
import {
  buildDraftFromItem,
  parsePageParam,
  parseTabParam,
  type DraftForm,
} from './helpers'
import { StatusHeader } from './StatusHeader'
import { TrackListPane } from './TrackListPane'
import { TrackTagEditor } from './TrackTagEditor'

const { useCallback, useEffect, useState } = React

const SemanticsMaintenance = () => {
  const navi = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const setPlaying = useSetAtom(playingState)
  const { music: curPlaying } = useAtomValue(musicState)
  const { isWideScreen } = useAtomValue(globalData)

  const [statsData, setStatsData] = useState<SemanticStatsResponse['stats'] | null>(null)
  const [taxonomy, setTaxonomy] = useState<SemanticTaxonomy | null>(null)
  const [searchText, setSearchText] = useState('')
  const [queryText, setQueryText] = useState('')
  const [total, setTotal] = useState(0)
  const [items, setItems] = useState<SemanticTrackItem[]>([])
  const [loading, setLoading] = useState(true)
  const [editingItem, setEditingItem] = useState<SemanticTrackItem | null>(null)
  const [draft, setDraft] = useState<DraftForm | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [autoTagStatus, setAutoTagStatus] = useState<AutoTagJobStatus | null>(null)
  const [triggeringAutoTag, setTriggeringAutoTag] = useState(false)

  const limit = 30
  const rawTabParam = searchParams.get('tab')
  const statusFilter = parseTabParam(rawTabParam)
  const rawPageParam = searchParams.get('p')
  const page = parsePageParam(rawPageParam)

  const updateUrlParams = useCallback(
    (updates: { tab?: SemanticFilterStatus; page?: number }) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (updates.tab !== undefined) {
            next.set('tab', updates.tab)
          }
          if (updates.page !== undefined) {
            next.set('p', String(Math.max(1, updates.page)))
          }
          return next
        },
        { replace: true }
      )
    },
    [setSearchParams]
  )

  useEffect(() => {
    if (rawTabParam !== statusFilter || rawPageParam !== String(page)) {
      updateUrlParams({ tab: statusFilter, page })
    }
  }, [rawTabParam, statusFilter, rawPageParam, page, updateUrlParams])

  const loadStats = useCallback(async () => {
    try {
      const resp = await getSemanticsStats()
      setStatsData(resp.stats)
      setTaxonomy(resp.taxonomy)
    } catch (err) {
      console.error('Failed to load semantics stats', err)
    }
  }, [])

  const loadTracks = useCallback(async () => {
    setLoading(true)
    try {
      const resp = await getSemanticsTracks({
        status: statusFilter,
        q: queryText || undefined,
        page,
        limit,
      })
      const maxPage = Math.max(1, Math.ceil(resp.total / limit))
      if (page > maxPage) {
        updateUrlParams({ page: maxPage })
        return
      }
      setItems(resp.items)
      setTotal(resp.total)
    } catch (err) {
      console.error('Failed to load semantics tracks', err)
      toast({ text: '加载语义标签列表失败' })
    } finally {
      setLoading(false)
    }
  }, [statusFilter, queryText, page, updateUrlParams])

  const loadAutoTagStatus = useCallback(async () => {
    try {
      const st = await getAutoTagStatus()
      setAutoTagStatus(st)
      return st
    } catch (err) {
      console.error('Failed to load auto-tag status', err)
      return null
    }
  }, [])

  useEffect(() => {
    void loadStats()
    void loadAutoTagStatus()
  }, [loadStats, loadAutoTagStatus])

  useEffect(() => {
    void loadTracks()
  }, [loadTracks])

  useEffect(() => {
    if (autoTagStatus?.phase !== 'running') return
    const timer = window.setInterval(async () => {
      const next = await loadAutoTagStatus()
      if (next && next.phase !== 'running') {
        if (next.lastMessage) {
          toast({ text: next.lastMessage })
        }
        await Promise.all([loadStats(), loadTracks()])
      }
    }, 2500)
    return () => window.clearInterval(timer)
  }, [autoTagStatus?.phase, loadAutoTagStatus, loadStats, loadTracks])

  const handleCloseModal = useCallback(() => {
    if (savingId) return
    setEditingItem(null)
    setDraft(null)
  }, [savingId])

  useEffect(() => {
    if (!editingItem) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleCloseModal()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [editingItem, handleCloseModal])

  const handlePlayItem = (index: number) => {
    const list = items.map((x) => x.music)
    if (list.length === 0) return
    setPlaying({ list, curIndex: index })
    if (!isWideScreen) {
      navi(ROUTES.PLAYING)
    }
  }

  const handleOpenEditor = (e: React.MouseEvent, item: SemanticTrackItem) => {
    e.stopPropagation()
    if (!item.music.id) {
      toast({ text: '该曲目缺少 ID（异常记录），请先执行曲库扫描自动修复或清理' })
      return
    }
    setEditingItem(item)
    setDraft(buildDraftFromItem(item))
  }

  const handleEditMetadata = (e: React.MouseEvent, musicId: string) => {
    e.stopPropagation()
    if (!musicId) {
      toast({ text: '该曲目缺少 ID（异常记录），请先执行曲库扫描自动修复或清理' })
      return
    }
    navi(ROUTES.MUSIC_EDITOR.replace(':id', musicId))
  }

  const handleSave = async (musicId: string) => {
    if (!draft) return
    if (draft.moods.length === 0) {
      toast({ text: '请至少选择 1 个情绪标签' })
      return
    }
    if (draft.scenes.length === 0) {
      toast({ text: '请至少选择 1 个场景标签' })
      return
    }
    setSavingId(musicId)
    try {
      await saveManualTrackSemantics(musicId, draft)
      toast({ text: '已保存并锁定为人工标签' })
      setEditingItem(null)
      setDraft(null)
      await Promise.all([loadStats(), loadTracks()])
    } catch (err) {
      console.error('Save manual semantics failed', err)
      toast({ text: '保存失败，请检查表单字段' })
    } finally {
      setSavingId(null)
    }
  }

  const handleClear = async (musicId: string) => {
    setSavingId(musicId)
    try {
      await deleteTrackSemantics(musicId)
      toast({ text: '已清除该曲目的语义标签' })
      setEditingItem(null)
      setDraft(null)
      await Promise.all([loadStats(), loadTracks()])
    } catch (err) {
      console.error('Delete semantics failed', err)
      toast({ text: '清除失败' })
    } finally {
      setSavingId(null)
    }
  }

  const handleStartAutoTag = async () => {
    if (triggeringAutoTag || autoTagStatus?.phase === 'running') return
    if (autoTagStatus && !autoTagStatus.configured) {
      toast({ text: '服务端未配置 LLM_API_KEY 环境变量，请先配置或通过 Agent 维护' })
      return
    }
    setTriggeringAutoTag(true)
    try {
      const resp = await startAutoTag({ scope: 'untagged_stale' })
      setAutoTagStatus(resp.status)
      if (resp.started) {
        toast({ text: resp.status.lastMessage || '已开始 AI 自动补齐语义标签' })
      } else if (resp.reason === 'no_pending_tracks') {
        toast({ text: '当前没有新增或元数据变更的待补齐曲目' })
      } else if (resp.error) {
        toast({ text: resp.error })
      }
    } catch (err: any) {
      const msg = err?.response?.data?.error || '触发自动打标失败'
      toast({ text: msg })
      if (err?.response?.data?.status) {
        setAutoTagStatus(err.response.data.status)
      }
    } finally {
      setTriggeringAutoTag(false)
    }
  }

  const handleCancelAutoTag = async () => {
    try {
      const resp = await cancelAutoTag()
      setAutoTagStatus(resp.status)
      toast({ text: '已发送停止指令' })
    } catch (err) {
      console.error('Cancel auto-tag failed', err)
      toast({ text: '停止任务失败' })
    }
  }

  const isSavingCurrent = Boolean(editingItem && savingId === editingItem.music.id)

  return (
    <div className="flex flex-col flex-1 min-h-0 overflow-y-auto pb-24 [-webkit-overflow-scrolling:touch]">
      <Navibar title="语义标签维护" />
      <div className="w-full box-border max-w-[960px] mx-auto p-4 flex flex-col gap-4">
        <StatusHeader
          statsData={statsData}
          autoTagStatus={autoTagStatus}
          triggeringAutoTag={triggeringAutoTag}
          statusFilter={statusFilter}
          searchText={searchText}
          onSearchTextChange={setSearchText}
          onSearchSubmit={() => {
            setQueryText(searchText.trim())
            updateUrlParams({ page: 1 })
          }}
          onTabChange={(tab) => {
            updateUrlParams({ tab, page: 1 })
            setEditingItem(null)
            setDraft(null)
          }}
          onStartAutoTag={() => void handleStartAutoTag()}
          onCancelAutoTag={() => void handleCancelAutoTag()}
        />

        <TrackListPane
          loading={loading}
          items={items}
          taxonomy={taxonomy}
          curPlayingId={curPlaying?.id}
          page={page}
          total={total}
          limit={limit}
          onPlayItem={handlePlayItem}
          onEditMetadata={handleEditMetadata}
          onOpenEditor={handleOpenEditor}
          onPageChange={(nextPage) => updateUrlParams({ page: nextPage })}
        />
      </div>

      {editingItem && draft && taxonomy && (
        <TrackTagEditor
          editingItem={editingItem}
          draft={draft}
          taxonomy={taxonomy}
          isSaving={isSavingCurrent}
          onDraftChange={setDraft}
          onClose={handleCloseModal}
          onSave={(musicId) => void handleSave(musicId)}
          onClear={(musicId) => void handleClear(musicId)}
        />
      )}
    </div>
  )
}

export default SemanticsMaintenance
