import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import cls from 'classnames'
import Navibar from '../Components/Navibar'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import { ROUTES } from '../consts'
import { formatDurationZh, getStatsOverview, getStatsTop } from '../API/analyticsApi'
import type {
    StatsDimension,
    StatsOverview,
    StatsRange,
    TopStatsItem,
    TopStatsSongItem,
} from '../../types/analytics'

const { useEffect, useState, useMemo } = React

const RANGE_OPTIONS: { key: StatsRange; label: string }[] = [
    { key: '7d', label: '近 7 天' },
    { key: '30d', label: '近 30 天' },
    { key: 'month', label: '本月' },
    { key: 'year', label: '今年' },
    { key: 'all', label: '全部' },
]

const DIMENSION_OPTIONS: { key: StatsDimension; label: string }[] = [
    { key: 'songs', label: '常听歌曲' },
    { key: 'artists', label: '常听歌手' },
    { key: 'albums', label: '常听专辑' },
]

const QUICK_PILL =
    'flex-1 border-0 bg-accent-soft text-accent rounded-[var(--radius-sm)] px-[10px] py-2 text-[12px] font-semibold cursor-pointer transition-opacity duration-150 hover:opacity-[0.88]'
const PILL_BASE =
    'border rounded-[var(--radius-sm)] px-3 py-1.5 text-[13px] cursor-pointer whitespace-nowrap transition-[border-color,color,background-color] duration-150'
const PILL_ACTIVE = 'border-accent bg-accent-soft text-accent font-semibold'
const PILL_IDLE = 'border-border bg-surface text-text-secondary font-medium hover:text-text'
const KPI_CARD = 'bg-surface border border-border rounded-[var(--radius-md)] p-3 flex flex-col gap-1'
const RANK_ROW = 'flex items-center gap-[10px] py-[10px] border-t border-border cursor-pointer'
const RANK_COVER = 'w-10 h-10 rounded-[var(--radius-sm)] object-cover shrink-0 bg-surface-elevated border border-border'
const RANK_COVER_ROUND = 'w-10 h-10 rounded-full object-cover shrink-0 bg-surface-elevated border border-border'
const RANK_TITLE = 'text-[14px] font-semibold text-text truncate'
const RANK_SUB = 'text-[12px] text-text-secondary truncate'
const RANK_COUNT = 'text-[12px] font-semibold text-text-secondary shrink-0'
const EMPTY_TEXT = 'text-center text-text-muted text-[14px] py-10 px-3'

const Stats: React.FC = () => {
    const navi = useNavigate()
    const setPlaying = useSetAtom(playingState)
    const { isWideScreen } = useAtomValue(globalData)

    const [range, setRange] = useState<StatsRange>('30d')
    const [dimension, setDimension] = useState<StatsDimension>('songs')
    const [overview, setOverview] = useState<StatsOverview | null>(null)
    const [topList, setTopList] = useState<TopStatsItem[]>([])
    const [loading, setLoading] = useState(true)
    const [topLoading, setTopLoading] = useState(true)

    useEffect(() => {
        let active = true
        setLoading(true)
        getStatsOverview(range)
            .then((res) => {
                if (active) setOverview(res)
            })
            .catch(() => {
                if (active) setOverview(null)
            })
            .finally(() => {
                if (active) setLoading(false)
            })
        return () => {
            active = false
        }
    }, [range])

    useEffect(() => {
        let active = true
        setTopLoading(true)
        getStatsTop(dimension, range, 15)
            .then((res) => {
                if (active) setTopList(res)
            })
            .catch(() => {
                if (active) setTopList([])
            })
            .finally(() => {
                if (active) setTopLoading(false)
            })
        return () => {
            active = false
        }
    }, [dimension, range])

    const playableTopSongs = useMemo(() => {
        if (dimension !== 'songs') return []
        return topList
            .filter((item): item is TopStatsSongItem => item.kind === 'songs' && Boolean(item.music))
            .map((item) => item.music!)
    }, [dimension, topList])

    const maxTrendMs = useMemo(() => {
        if (!overview?.trendSeries.length) return 1
        return Math.max(1, ...overview.trendSeries.map((p) => p.playedMs))
    }, [overview?.trendSeries])

    const maxHourMs = useMemo(() => {
        if (!overview?.hourDistribution.length) return 1
        return Math.max(1, ...overview.hourDistribution)
    }, [overview?.hourDistribution])

    return (
        <div className="flex flex-col flex-1 min-h-0 overflow-y-auto [-webkit-overflow-scrolling:touch] pb-8 bg-bg">
            <Navibar title="听歌统计" />
            <div className="px-4 pt-[14px] pb-7 flex flex-col gap-[14px]">
                <div className="flex gap-[10px]">
                    <button type="button" className={QUICK_PILL} onClick={() => navi(ROUTES.STATS_HISTORY)}>
                        播放历史 →
                    </button>
                    <button type="button" className={QUICK_PILL} onClick={() => navi(ROUTES.STATS_REPORT)}>
                        月度 / 年度报告 →
                    </button>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-0.5">
                    {RANGE_OPTIONS.map((opt) => (
                        <button
                            key={opt.key}
                            type="button"
                            className={cls(PILL_BASE, range === opt.key ? PILL_ACTIVE : PILL_IDLE)}
                            onClick={() => setRange(opt.key)}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>

                {loading ? (
                    <div className={EMPTY_TEXT}>加载统计数据...</div>
                ) : !overview ? (
                    <div className={EMPTY_TEXT}>暂无统计数据</div>
                ) : (
                    <>
                        <div className="grid grid-cols-2 gap-[10px]">
                            <div className={KPI_CARD}>
                                <span className="text-[12px] text-text-secondary">累计听歌</span>
                                <span className="text-[19px] font-bold text-text tabular-nums">
                                    {formatDurationZh(overview.totalPlayedMs)}
                                </span>
                                <span className="text-[11px] text-text-muted">有效播放 {overview.effectivePlays} 次</span>
                            </div>
                            <div className={KPI_CARD}>
                                <span className="text-[12px] text-text-secondary">听过曲目</span>
                                <span className="text-[19px] font-bold text-text tabular-nums">{overview.uniqueSongs} 首</span>
                                <span className="text-[11px] text-text-muted">
                                    {overview.uniqueArtists} 位歌手 · {overview.uniqueAlbums} 张专辑
                                </span>
                            </div>
                            <div className={KPI_CARD}>
                                <span className="text-[12px] text-text-secondary">活跃天数</span>
                                <span className="text-[19px] font-bold text-text tabular-nums">{overview.activeDays} 天</span>
                                <span className="text-[11px] text-text-muted">
                                    连续 {overview.currentStreakDays} 天（最长 {overview.longestStreakDays} 天）
                                </span>
                            </div>
                            <div className={KPI_CARD}>
                                <span className="text-[12px] text-text-secondary">平均完播率</span>
                                <span className="text-[19px] font-bold text-text tabular-nums">
                                    {Math.round(overview.avgCompletionRate * 100)}%
                                </span>
                                <span className="text-[11px] text-text-muted">
                                    {overview.peakHour !== null
                                        ? `高峰 ${String(overview.peakHour).padStart(2, '0')}:00`
                                        : '暂无高峰时段'}
                                </span>
                            </div>
                        </div>

                        {overview.trendSeries.length > 0 ? (
                            <div className="bg-surface border border-border rounded-[var(--radius-md)] p-[14px]">
                                <div className="text-[15px] font-bold text-text">听歌时长趋势</div>
                                <div className="flex items-end gap-2 overflow-x-auto pt-2">
                                    {overview.trendSeries.map((point) => {
                                        const h =
                                            point.playedMs > 0
                                                ? Math.max(6, Math.round((point.playedMs / maxTrendMs) * 86))
                                                : 3
                                        return (
                                            <div
                                                key={point.key}
                                                className="flex flex-col items-center w-7 shrink-0 gap-1"
                                                title={`${point.key}: ${formatDurationZh(point.playedMs)}`}
                                            >
                                                <div className="h-[92px] flex items-end">
                                                    <div
                                                        className="w-[14px] rounded-[4px] bg-accent"
                                                        style={{ height: h, opacity: point.playedMs > 0 ? 1 : 0.25 }}
                                                    />
                                                </div>
                                                <span className="text-[10px] text-text-muted">{point.label}</span>
                                            </div>
                                        )
                                    })}
                                </div>
                            </div>
                        ) : null}

                        <div className="bg-surface border border-border rounded-[var(--radius-md)] p-[14px]">
                            <div className="flex items-center justify-between mb-1">
                                <span className="text-[15px] font-bold text-text">24 小时听歌分布</span>
                                {overview.peakHour !== null ? (
                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-accent-soft text-accent shrink-0">
                                        高峰 {String(overview.peakHour).padStart(2, '0')}:00
                                    </span>
                                ) : null}
                            </div>
                            <div className="flex items-end gap-0.5 pt-2">
                                {overview.hourDistribution.map((ms, hour) => {
                                    const h = ms > 0 ? Math.max(5, Math.round((ms / maxHourMs) * 62)) : 2
                                    const isPeak = overview.peakHour === hour && ms > 0
                                    return (
                                        <div
                                            key={hour}
                                            className="flex-1 flex flex-col items-center gap-1"
                                            title={`${hour}:00 - ${formatDurationZh(ms)}`}
                                        >
                                            <div className="h-[68px] w-full flex items-end justify-center">
                                                <div
                                                    className="w-[72%] rounded-[3px]"
                                                    style={{
                                                        height: h,
                                                        backgroundColor: isPeak ? 'var(--accent)' : 'var(--text-muted)',
                                                        opacity: ms > 0 ? (isPeak ? 1 : 0.6) : 0.2,
                                                    }}
                                                />
                                            </div>
                                            <span className="text-[10px] text-text-muted h-[14px]">
                                                {hour % 6 === 0 ? hour : ''}
                                            </span>
                                        </div>
                                    )
                                })}
                            </div>
                        </div>

                        <div className="flex gap-2 overflow-x-auto pb-0.5">
                            {DIMENSION_OPTIONS.map((opt) => (
                                <button
                                    key={opt.key}
                                    type="button"
                                    className={cls('flex-1', PILL_BASE, dimension === opt.key ? PILL_ACTIVE : PILL_IDLE)}
                                    onClick={() => setDimension(opt.key)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>

                        <div className="bg-surface border border-border rounded-[var(--radius-md)] px-[14px] py-1">
                            {topLoading ? (
                                <div className={EMPTY_TEXT}>加载榜单...</div>
                            ) : topList.length === 0 ? (
                                <div className={EMPTY_TEXT}>该时间段暂无排行数据</div>
                            ) : (
                                topList.map((item, idx) => {
                                    const rankCls = cls(
                                        'w-[22px] text-center text-[13px] shrink-0',
                                        idx < 3 ? 'text-accent font-bold' : 'font-semibold text-text-muted'
                                    )
                                    const rowCls = cls(RANK_ROW, idx === 0 && 'border-t-0')
                                    if (item.kind === 'songs') {
                                        const song = item.music
                                        return (
                                            <div
                                                key={item.musicId}
                                                className={rowCls}
                                                onClick={() => {
                                                    if (!song) return
                                                    const pos = playableTopSongs.findIndex((m) => m.id === song.id)
                                                    if (pos >= 0) {
                                                        setPlaying({ list: playableTopSongs, curIndex: pos })
                                                        if (!isWideScreen) navi(ROUTES.PLAYING)
                                                    }
                                                }}
                                            >
                                                <span className={rankCls}>{idx + 1}</span>
                                                {song?.albumId ? (
                                                    <img
                                                        src={`/file/album_cover/${encodeURIComponent(song.albumId)}`}
                                                        alt={song.title}
                                                        className={RANK_COVER}
                                                    />
                                                ) : (
                                                    <div className={RANK_COVER} />
                                                )}
                                                <div className="flex-1 min-w-0">
                                                    <div className={RANK_TITLE}>{song?.title || '未知歌曲'}</div>
                                                    <div className={RANK_SUB}>
                                                        {song?.artist || '未知歌手'} · {formatDurationZh(item.playedMs)}
                                                    </div>
                                                </div>
                                                <span className={RANK_COUNT}>{item.playCount} 次</span>
                                            </div>
                                        )
                                    }
                                    if (item.kind === 'artists') {
                                        return (
                                            <div key={item.artist} className={cls(rowCls, 'cursor-default')}>
                                                <span className={rankCls}>{idx + 1}</span>
                                                {item.coverAlbumId ? (
                                                    <img
                                                        src={`/file/album_cover/${encodeURIComponent(item.coverAlbumId)}`}
                                                        alt={item.artist}
                                                        className={RANK_COVER_ROUND}
                                                    />
                                                ) : (
                                                    <div className={RANK_COVER_ROUND} />
                                                )}
                                                <div className="flex-1 min-w-0">
                                                    <div className={RANK_TITLE}>{item.artist}</div>
                                                    <div className={RANK_SUB}>
                                                        {item.uniqueSongs} 首歌曲 · {formatDurationZh(item.playedMs)}
                                                    </div>
                                                </div>
                                                <span className={RANK_COUNT}>{item.playCount} 次</span>
                                            </div>
                                        )
                                    }
                                    return (
                                        <div
                                            key={item.albumId || item.album}
                                            className={rowCls}
                                            onClick={() => {
                                                if (item.albumId) {
                                                    navi(ROUTES.ALBUM_DETAIL.replace(':albumId', item.albumId))
                                                }
                                            }}
                                        >
                                            <span className={rankCls}>{idx + 1}</span>
                                            {item.albumId ? (
                                                <img
                                                    src={`/file/album_cover/${encodeURIComponent(item.albumId)}`}
                                                    alt={item.album}
                                                    className={RANK_COVER}
                                                />
                                            ) : (
                                                <div className={RANK_COVER} />
                                            )}
                                            <div className="flex-1 min-w-0">
                                                <div className={RANK_TITLE}>{item.album}</div>
                                                <div className={RANK_SUB}>
                                                    {item.artist} · {formatDurationZh(item.playedMs)}
                                                </div>
                                            </div>
                                            <span className={RANK_COUNT}>{item.playCount} 次</span>
                                        </div>
                                    )
                                })
                            )}
                        </div>
                    </>
                )}
            </div>
        </div>
    )
}

export default Stats
