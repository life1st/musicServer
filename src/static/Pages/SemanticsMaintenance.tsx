import * as React from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import cls from 'classnames'
import Navibar from '../Components/Navibar'
import { Svg } from '../Components/Svg'
import { toast } from '../Components/ModalBox/Toast'
import { musicState, playingState } from '../model/playing'
import { globalData } from '../model/global'
import { ROUTES } from '../consts'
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
    type SemanticItemStatus,
    type SemanticStatsResponse,
    type SemanticTaxonomy,
    type SemanticTrackItem,
} from '../API/semanticsApi'
import {
    MAX_MOODS,
    MAX_SCENES,
    MAX_SUB_GENRES,
    type PrimaryGenre,
    type SemanticEra,
    type SemanticLanguage,
    type SemanticMood,
    type SemanticScene,
    type SubGenre,
    type VocalType,
} from '../../types/semantics'
import * as style from './SemanticsMaintenance.module.less'

const { useCallback, useEffect, useState } = React

const icEdit = require('../imgs/ic-edit.svg')
const icCd = require('../imgs/ic-cd.svg')

interface DraftForm {
    primaryGenre: PrimaryGenre
    subGenres: SubGenre[]
    moods: SemanticMood[]
    scenes: SemanticScene[]
    energy: number
    valence: number
    tempo: number
    language: SemanticLanguage
    vocalType: VocalType
    era: SemanticEra
}

const FILTER_TABS: Array<{ key: SemanticFilterStatus; label: string }> = [
    { key: 'missing', label: '待补齐' },
    { key: 'untagged', label: '无标签' },
    { key: 'low_confidence', label: '低置信度' },
    { key: 'stale', label: '元数据变更' },
    { key: 'manual', label: '已人工锁定' },
    { key: 'all', label: '全部曲库' },
]

const DEFAULT_TAB: SemanticFilterStatus = 'missing'
const VALID_TAB_KEYS = new Set<string>(FILTER_TABS.map((t) => t.key))

function parseTabParam(raw: string | null): SemanticFilterStatus {
    if (raw && VALID_TAB_KEYS.has(raw)) {
        return raw as SemanticFilterStatus
    }
    return DEFAULT_TAB
}

function parsePageParam(raw: string | null): number {
    if (!raw) return 1
    const parsed = Number.parseInt(raw, 10)
    return Number.isFinite(parsed) && parsed >= 1 ? parsed : 1
}

function buildDraftFromItem(item: SemanticTrackItem): DraftForm {
    const sem = item.semantics
    return {
        primaryGenre: sem?.primaryGenre ?? 'pop',
        subGenres: sem?.subGenres ? [...sem.subGenres] : [],
        moods: sem?.moods?.length ? [...sem.moods] : ['chill'],
        scenes: sem?.scenes?.length ? [...sem.scenes] : ['relax'],
        energy: sem?.energy ?? 3,
        valence: sem?.valence ?? 3,
        tempo: sem?.tempo ?? 3,
        language: sem?.language ?? 'zh',
        vocalType: sem?.vocalType ?? 'male',
        era: sem?.era ?? '2010s',
    }
}

function toggleMultiValue<T extends string>(list: T[], val: T, max: number): T[] {
    if (list.includes(val)) {
        return list.filter((x) => x !== val)
    }
    if (list.length >= max) {
        return [...list.slice(1), val]
    }
    return [...list, val]
}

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
        setPlaying({
            list,
            curIndex: index,
        })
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

    const totalPages = Math.max(1, Math.ceil(total / limit))
    const coveragePct =
        statsData && statsData.totalTracks > 0
            ? ((statsData.upToDateTracks / statsData.totalTracks) * 100).toFixed(1)
            : '0.0'

    const isSavingCurrent = Boolean(editingItem && savingId === editingItem.music.id)

    return (
        <div className={style.pageWrap}>
            <Navibar title="语义标签维护" />
            <div className={style.pageInner}>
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
                                    onClick={() => void handleCancelAutoTag()}
                                >
                                    停止打标
                                </button>
                            ) : (
                                <button
                                    type="button"
                                    className={style.primaryBtn}
                                    disabled={triggeringAutoTag}
                                    onClick={() => void handleStartAutoTag()}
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
                                onClick={() => {
                                    updateUrlParams({ tab: tab.key, page: 1 })
                                    setEditingItem(null)
                                    setDraft(null)
                                }}
                            >
                                {tab.label}
                            </button>
                        ))}
                    </div>

                    <form
                        onSubmit={(e) => {
                            e.preventDefault()
                            setQueryText(searchText.trim())
                            updateUrlParams({ page: 1 })
                        }}
                        style={{ display: 'flex', gap: 6 }}
                    >
                        <input
                            className={style.searchInput}
                            value={searchText}
                            onChange={(e) => setSearchText(e.target.value)}
                            placeholder="搜索歌名 / 歌手 / 专辑..."
                        />
                        <button type="submit" className={style.secondaryBtn}>
                            筛选
                        </button>
                    </form>
                </div>

                {loading ? (
                    <div className={style.emptyText}>加载中...</div>
                ) : items.length === 0 ? (
                    <div className={style.emptyText}>当前筛选条件下没有需要处理的曲目</div>
                ) : (
                    <div className={style.list}>
                        {items.map((item, idx) => {
                            const isPlaying = curPlaying?.id === item.music.id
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
                                    <div
                                        className={style.rowHeader}
                                        onClick={() => handlePlayItem(idx)}
                                    >
                                        <div className={style.rowMain}>
                                            <div
                                                className={cls(
                                                    style.rowTitle,
                                                    isPlaying && style.rowTitleActive
                                                )}
                                            >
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
                                            {isPlaying ? (
                                                <Svg src={icCd} className={style.icPlaying} />
                                            ) : null}
                                            {renderStatusBadge(item.status, sem?.confidence)}
                                            <button
                                                type="button"
                                                className={style.iconBtn}
                                                title="编辑歌曲信息"
                                                aria-label="编辑歌曲信息"
                                                onClick={(e) => handleEditMetadata(e, item.music.id)}
                                            >
                                                <Svg src={icEdit} className={style.icEdit} />
                                            </button>
                                            <button
                                                type="button"
                                                className={style.editTagBtn}
                                                onClick={(e) => handleOpenEditor(e, item)}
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
                            onClick={() => updateUrlParams({ page: Math.max(1, page - 1) })}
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
                            onClick={() => updateUrlParams({ page: Math.min(totalPages, page + 1) })}
                        >
                            下一页
                        </button>
                    </div>
                )}
            </div>

            {editingItem &&
                draft &&
                taxonomy &&
                typeof document !== 'undefined' &&
                createPortal(
                    <div
                        className={style.modalOverlay}
                        role="dialog"
                        aria-modal="true"
                        aria-label="编辑语义标签"
                        onClick={(e) => {
                            if (e.target === e.currentTarget) {
                                handleCloseModal()
                            }
                        }}
                    >
                        <div className={style.modal}>
                            <div className={style.modalHeader}>
                                <div className={style.modalTitleWrap}>
                                    <h3 className={style.modalTitle}>
                                        {editingItem.music.title || '未命名歌曲'}
                                    </h3>
                                    <div className={style.modalSub}>
                                        {editingItem.music.artist || '未知歌手'}
                                        {editingItem.music.album ? ` · ${editingItem.music.album}` : ''}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className={style.modalCloseBtn}
                                    aria-label="关闭弹窗"
                                    disabled={isSavingCurrent}
                                    onClick={handleCloseModal}
                                >
                                    ✕
                                </button>
                            </div>

                            <div className={style.modalBody}>
                                <div className={style.fieldGrid}>
                                    <div className={style.fieldBlock}>
                                        <span className={style.fieldLabel}>主风格</span>
                                        <select
                                            className={style.selectInput}
                                            value={draft.primaryGenre}
                                            onChange={(e) =>
                                                setDraft({
                                                    ...draft,
                                                    primaryGenre: e.target.value as PrimaryGenre,
                                                })
                                            }
                                        >
                                            {taxonomy.primaryGenres.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                    {opt.label} ({opt.value})
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className={style.fieldBlock}>
                                        <span className={style.fieldLabel}>语种</span>
                                        <select
                                            className={style.selectInput}
                                            value={draft.language}
                                            onChange={(e) =>
                                                setDraft({
                                                    ...draft,
                                                    language: e.target.value as SemanticLanguage,
                                                })
                                            }
                                        >
                                            {taxonomy.languages.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                    {opt.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className={style.fieldBlock}>
                                        <span className={style.fieldLabel}>人声类型</span>
                                        <select
                                            className={style.selectInput}
                                            value={draft.vocalType}
                                            onChange={(e) =>
                                                setDraft({
                                                    ...draft,
                                                    vocalType: e.target.value as VocalType,
                                                })
                                            }
                                        >
                                            {taxonomy.vocalTypes.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                    {opt.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div className={style.fieldBlock}>
                                        <span className={style.fieldLabel}>年代</span>
                                        <select
                                            className={style.selectInput}
                                            value={draft.era}
                                            onChange={(e) =>
                                                setDraft({
                                                    ...draft,
                                                    era: e.target.value as SemanticEra,
                                                })
                                            }
                                        >
                                            {taxonomy.eras.map((opt) => (
                                                <option key={opt.value} value={opt.value}>
                                                    {opt.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                </div>

                                <div className={style.fieldGrid}>
                                    {(
                                        [
                                            ['energy', '能量感 (1柔和 - 5炸裂)'],
                                            ['valence', '明亮度 (1忧郁 - 5欢快)'],
                                            ['tempo', '节奏速度 (1舒缓 - 5疾速)'],
                                        ] as const
                                    ).map(([field, label]) => (
                                        <div key={field} className={style.fieldBlock}>
                                            <span className={style.fieldLabel}>{label}</span>
                                            <div className={style.scaleRow}>
                                                {[1, 2, 3, 4, 5].map((n) => (
                                                    <button
                                                        key={n}
                                                        type="button"
                                                        className={`${style.scaleBtn} ${
                                                            draft[field] === n
                                                                ? style.scaleBtnActive
                                                                : ''
                                                        }`}
                                                        onClick={() =>
                                                            setDraft({ ...draft, [field]: n })
                                                        }
                                                    >
                                                        {n}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <div className={style.fieldBlock}>
                                    <span className={style.fieldLabel}>
                                        情绪（最多选 {MAX_MOODS} 个，已选 {draft.moods.length}）
                                    </span>
                                    <div className={style.chipWrap}>
                                        {taxonomy.moods.map((opt) => {
                                            const active = draft.moods.includes(
                                                opt.value as SemanticMood
                                            )
                                            return (
                                                <button
                                                    key={opt.value}
                                                    type="button"
                                                    className={`${style.chip} ${
                                                        active ? style.chipActive : ''
                                                    }`}
                                                    onClick={() =>
                                                        setDraft({
                                                            ...draft,
                                                            moods: toggleMultiValue(
                                                                draft.moods,
                                                                opt.value as SemanticMood,
                                                                MAX_MOODS
                                                            ),
                                                        })
                                                    }
                                                >
                                                    {opt.label}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>

                                <div className={style.fieldBlock}>
                                    <span className={style.fieldLabel}>
                                        场景（最多选 {MAX_SCENES} 个，已选 {draft.scenes.length}）
                                    </span>
                                    <div className={style.chipWrap}>
                                        {taxonomy.scenes.map((opt) => {
                                            const active = draft.scenes.includes(
                                                opt.value as SemanticScene
                                            )
                                            return (
                                                <button
                                                    key={opt.value}
                                                    type="button"
                                                    className={`${style.chip} ${
                                                        active ? style.chipActive : ''
                                                    }`}
                                                    onClick={() =>
                                                        setDraft({
                                                            ...draft,
                                                            scenes: toggleMultiValue(
                                                                draft.scenes,
                                                                opt.value as SemanticScene,
                                                                MAX_SCENES
                                                            ),
                                                        })
                                                    }
                                                >
                                                    {opt.label}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>

                                <div className={style.fieldBlock}>
                                    <span className={style.fieldLabel}>
                                        细分风格（可选，最多 {MAX_SUB_GENRES} 个，已选 {draft.subGenres.length}）
                                    </span>
                                    <div className={style.chipWrap}>
                                        {taxonomy.subGenres.map((opt) => {
                                            const active = draft.subGenres.includes(
                                                opt.value as SubGenre
                                            )
                                            return (
                                                <button
                                                    key={opt.value}
                                                    type="button"
                                                    className={`${style.chip} ${
                                                        active ? style.chipActive : ''
                                                    }`}
                                                    onClick={() =>
                                                        setDraft({
                                                            ...draft,
                                                            subGenres: toggleMultiValue(
                                                                draft.subGenres,
                                                                opt.value as SubGenre,
                                                                MAX_SUB_GENRES
                                                            ),
                                                        })
                                                    }
                                                >
                                                    {opt.label}
                                                </button>
                                            )
                                        })}
                                    </div>
                                </div>
                            </div>

                            <div className={style.modalFooter}>
                                {editingItem.semantics && (
                                    <button
                                        type="button"
                                        className={style.dangerBtn}
                                        disabled={isSavingCurrent}
                                        onClick={() => void handleClear(editingItem.music.id)}
                                    >
                                        清除标签
                                    </button>
                                )}
                                <button
                                    type="button"
                                    className={style.secondaryBtn}
                                    disabled={isSavingCurrent}
                                    onClick={handleCloseModal}
                                >
                                    取消
                                </button>
                                <button
                                    type="button"
                                    className={style.primaryBtn}
                                    disabled={isSavingCurrent}
                                    onClick={() => void handleSave(editingItem.music.id)}
                                >
                                    {isSavingCurrent ? '保存中...' : '保存为人工标签'}
                                </button>
                            </div>
                        </div>
                    </div>,
                    document.body
                )}
        </div>
    )
}

export default SemanticsMaintenance
