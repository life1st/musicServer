import * as React from 'react'
import Navibar from '../Components/Navibar'
import { toast } from '../Components/ModalBox/Toast'
import {
    deleteTrackSemantics,
    getSemanticsStats,
    getSemanticsTracks,
    saveManualTrackSemantics,
    type SemanticFilterStatus,
    type SemanticItemStatus,
    type SemanticStatsResponse,
    type SemanticTaxonomy,
    type SemanticTrackItem,
} from '../API/semanticsApi'
import type {
    PrimaryGenre,
    SemanticEra,
    SemanticLanguage,
    SemanticMood,
    SemanticScene,
    SubGenre,
    VocalType,
} from '../../types/semantics'
import * as style from './SemanticsMaintenance.module.less'

const { useCallback, useEffect, useState } = React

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
    const [statsData, setStatsData] = useState<SemanticStatsResponse['stats'] | null>(null)
    const [taxonomy, setTaxonomy] = useState<SemanticTaxonomy | null>(null)
    const [statusFilter, setStatusFilter] = useState<SemanticFilterStatus>('missing')
    const [searchText, setSearchText] = useState('')
    const [queryText, setQueryText] = useState('')
    const [page, setPage] = useState(1)
    const [total, setTotal] = useState(0)
    const [items, setItems] = useState<SemanticTrackItem[]>([])
    const [loading, setLoading] = useState(true)
    const [expandedId, setExpandedId] = useState<string | null>(null)
    const [draft, setDraft] = useState<DraftForm | null>(null)
    const [savingId, setSavingId] = useState<string | null>(null)

    const limit = 30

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
            setItems(resp.items)
            setTotal(resp.total)
        } catch (err) {
            console.error('Failed to load semantics tracks', err)
            toast({ text: '加载语义标签列表失败' })
        } finally {
            setLoading(false)
        }
    }, [statusFilter, queryText, page])

    useEffect(() => {
        void loadStats()
    }, [loadStats])

    useEffect(() => {
        void loadTracks()
    }, [loadTracks])

    const handleToggleExpand = (item: SemanticTrackItem) => {
        if (expandedId === item.music.id) {
            setExpandedId(null)
            setDraft(null)
            return
        }
        setExpandedId(item.music.id)
        setDraft(buildDraftFromItem(item))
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
            setExpandedId(null)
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
            setExpandedId(null)
            setDraft(null)
            await Promise.all([loadStats(), loadTracks()])
        } catch (err) {
            console.error('Delete semantics failed', err)
            toast({ text: '清除失败' })
        } finally {
            setSavingId(null)
        }
    }

    const totalPages = Math.max(1, Math.ceil(total / limit))
    const coveragePct =
        statsData && statsData.totalTracks > 0
            ? ((statsData.upToDateTracks / statsData.totalTracks) * 100).toFixed(1)
            : '0.0'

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
                                    setStatusFilter(tab.key)
                                    setPage(1)
                                    setExpandedId(null)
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
                            setPage(1)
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
                        {items.map((item) => {
                            const isOpen = expandedId === item.music.id
                            const sem = item.semantics
                            const genreLabel =
                                sem && taxonomy
                                    ? taxonomy.primaryGenres.find((g) => g.value === sem.primaryGenre)?.label ??
                                      sem.primaryGenre
                                    : null
                            return (
                                <div key={item.music.id} className={style.rowCard}>
                                    <div
                                        className={style.rowHeader}
                                        onClick={() => handleToggleExpand(item)}
                                    >
                                        <div className={style.rowMain}>
                                            <div className={style.rowTitle}>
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
                                            {renderStatusBadge(item.status, sem?.confidence)}
                                            <span style={{ fontSize: 12, opacity: 0.6 }}>
                                                {isOpen ? '收起' : '编辑'}
                                            </span>
                                        </div>
                                    </div>

                                    {isOpen && draft && taxonomy && (
                                        <div className={style.editorPanel}>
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
                                                    情绪（最多选 3 个，已选 {draft.moods.length}）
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
                                                                            3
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
                                                    场景（最多选 3 个，已选 {draft.scenes.length}）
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
                                                                            3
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
                                                    细分风格（可选，最多 3 个，已选 {draft.subGenres.length}）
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
                                                                            3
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

                                            <div className={style.editorActions}>
                                                {sem && (
                                                    <button
                                                        type="button"
                                                        className={style.dangerBtn}
                                                        disabled={savingId === item.music.id}
                                                        onClick={() => void handleClear(item.music.id)}
                                                    >
                                                        清除标签
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    className={style.secondaryBtn}
                                                    onClick={() => {
                                                        setExpandedId(null)
                                                        setDraft(null)
                                                    }}
                                                >
                                                    取消
                                                </button>
                                                <button
                                                    type="button"
                                                    className={style.primaryBtn}
                                                    disabled={savingId === item.music.id}
                                                    onClick={() => void handleSave(item.music.id)}
                                                >
                                                    {savingId === item.music.id
                                                        ? '保存中...'
                                                        : '保存为人工标签'}
                                                </button>
                                            </div>
                                        </div>
                                    )}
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
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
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
                            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                            下一页
                        </button>
                    </div>
                )}
            </div>
        </div>
    )
}

export default SemanticsMaintenance
