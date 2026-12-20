import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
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
import * as style from './styles/Analytics.module.less'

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
        <div className={style.pageWrap}>
            <Navibar title="听歌统计" />
            <div className={style.pageInner}>
                <div className={style.statsQuickRow} style={{ padding: 0 }}>
                    <button
                        type="button"
                        className={style.statsQuickPill}
                        onClick={() => navi(ROUTES.STATS_HISTORY)}
                    >
                        播放历史 →
                    </button>
                    <button
                        type="button"
                        className={style.statsQuickPill}
                        onClick={() => navi(ROUTES.STATS_REPORT)}
                    >
                        月度 / 年度报告 →
                    </button>
                </div>

                <div className={style.pillRow}>
                    {RANGE_OPTIONS.map((opt) => (
                        <button
                            key={opt.key}
                            type="button"
                            className={`${style.pill} ${range === opt.key ? style.pillActive : ''}`}
                            onClick={() => setRange(opt.key)}
                        >
                            {opt.label}
                        </button>
                    ))}
                </div>

                {loading ? (
                    <div className={style.emptyText}>加载统计数据...</div>
                ) : !overview ? (
                    <div className={style.emptyText}>暂无统计数据</div>
                ) : (
                    <>
                        <div className={style.kpiGrid}>
                            <div className={style.kpiCard}>
                                <span className={style.kpiLabel}>累计听歌</span>
                                <span className={style.kpiValue}>{formatDurationZh(overview.totalPlayedMs)}</span>
                                <span className={style.kpiSub}>有效播放 {overview.effectivePlays} 次</span>
                            </div>
                            <div className={style.kpiCard}>
                                <span className={style.kpiLabel}>听过曲目</span>
                                <span className={style.kpiValue}>{overview.uniqueSongs} 首</span>
                                <span className={style.kpiSub}>
                                    {overview.uniqueArtists} 位歌手 · {overview.uniqueAlbums} 张专辑
                                </span>
                            </div>
                            <div className={style.kpiCard}>
                                <span className={style.kpiLabel}>活跃天数</span>
                                <span className={style.kpiValue}>{overview.activeDays} 天</span>
                                <span className={style.kpiSub}>
                                    连续 {overview.currentStreakDays} 天（最长 {overview.longestStreakDays} 天）
                                </span>
                            </div>
                            <div className={style.kpiCard}>
                                <span className={style.kpiLabel}>平均完播率</span>
                                <span className={style.kpiValue}>
                                    {Math.round(overview.avgCompletionRate * 100)}%
                                </span>
                                <span className={style.kpiSub}>
                                    {overview.peakHour !== null
                                        ? `高峰 ${String(overview.peakHour).padStart(2, '0')}:00`
                                        : '暂无高峰时段'}
                                </span>
                            </div>
                        </div>

                        {overview.trendSeries.length > 0 ? (
                            <div className={style.card}>
                                <div className={style.sectionTitle} style={{ fontSize: 15 }}>
                                    听歌时长趋势
                                </div>
                                <div className={style.trendScroll}>
                                    {overview.trendSeries.map((point) => {
                                        const h =
                                            point.playedMs > 0
                                                ? Math.max(6, Math.round((point.playedMs / maxTrendMs) * 86))
                                                : 3
                                        return (
                                            <div
                                                key={point.key}
                                                className={style.barCol}
                                                title={`${point.key}: ${formatDurationZh(point.playedMs)}`}
                                            >
                                                <div className={style.barTrack}>
                                                    <div
                                                        className={style.barFill}
                                                        style={{
                                                            height: h,
                                                            opacity: point.playedMs > 0 ? 1 : 0.25,
                                                        }}
                                                    />
                                                </div>
                                                <span className={style.barLabel}>{point.label}</span>
                                            </div>
                                        )
                                    })}
                                </div>
                            </div>
                        ) : null}

                        <div className={style.card}>
                            <div className={style.sectionHeader} style={{ marginBottom: 4 }}>
                                <span className={style.sectionTitle} style={{ fontSize: 15 }}>
                                    24 小时听歌分布
                                </span>
                                {overview.peakHour !== null ? (
                                    <span className={style.badge}>
                                        高峰 {String(overview.peakHour).padStart(2, '0')}:00
                                    </span>
                                ) : null}
                            </div>
                            <div className={style.hourGrid}>
                                {overview.hourDistribution.map((ms, hour) => {
                                    const h = ms > 0 ? Math.max(5, Math.round((ms / maxHourMs) * 62)) : 2
                                    const isPeak = overview.peakHour === hour && ms > 0
                                    return (
                                        <div
                                            key={hour}
                                            className={style.hourCol}
                                            title={`${hour}:00 - ${formatDurationZh(ms)}`}
                                        >
                                            <div className={style.hourTrack}>
                                                <div
                                                    className={style.hourBar}
                                                    style={{
                                                        height: h,
                                                        backgroundColor: isPeak ? '#4b6bfb' : '#8b95a5',
                                                        opacity: ms > 0 ? (isPeak ? 1 : 0.6) : 0.2,
                                                    }}
                                                />
                                            </div>
                                            <span className={style.hourLabel}>{hour % 6 === 0 ? hour : ''}</span>
                                        </div>
                                    )
                                })}
                            </div>
                        </div>

                        <div className={style.pillRow}>
                            {DIMENSION_OPTIONS.map((opt) => (
                                <button
                                    key={opt.key}
                                    type="button"
                                    style={{ flex: 1 }}
                                    className={`${style.pill} ${dimension === opt.key ? style.pillActive : ''}`}
                                    onClick={() => setDimension(opt.key)}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>

                        <div className={style.card} style={{ paddingTop: 4, paddingBottom: 4 }}>
                            {topLoading ? (
                                <div className={style.emptyText}>加载榜单...</div>
                            ) : topList.length === 0 ? (
                                <div className={style.emptyText}>该时间段暂无排行数据</div>
                            ) : (
                                topList.map((item, idx) => {
                                    if (item.kind === 'songs') {
                                        const song = item.music
                                        return (
                                            <div
                                                key={item.musicId}
                                                className={style.rankRow}
                                                style={idx === 0 ? { borderTop: 'none' } : undefined}
                                                onClick={() => {
                                                    if (!song) return
                                                    const pos = playableTopSongs.findIndex((m) => m.id === song.id)
                                                    if (pos >= 0) {
                                                        setPlaying({ list: playableTopSongs, curIndex: pos })
                                                        if (!isWideScreen) navi(ROUTES.PLAYING)
                                                    }
                                                }}
                                            >
                                                <span className={`${style.rankNum} ${idx < 3 ? style.rankTop : ''}`}>
                                                    {idx + 1}
                                                </span>
                                                {song?.albumId ? (
                                                    <img
                                                        src={`/file/album_cover/${encodeURIComponent(song.albumId)}`}
                                                        alt={song.title}
                                                        className={style.rankCover}
                                                    />
                                                ) : (
                                                    <div className={style.rankCover} />
                                                )}
                                                <div className={style.rankInfo}>
                                                    <div className={style.rankTitle}>{song?.title || '未知歌曲'}</div>
                                                    <div className={style.rankSub}>
                                                        {song?.artist || '未知歌手'} · {formatDurationZh(item.playedMs)}
                                                    </div>
                                                </div>
                                                <span className={style.rankCount}>{item.playCount} 次</span>
                                            </div>
                                        )
                                    }
                                    if (item.kind === 'artists') {
                                        return (
                                            <div
                                                key={item.artist}
                                                className={style.rankRow}
                                                style={idx === 0 ? { borderTop: 'none', cursor: 'default' } : { cursor: 'default' }}
                                            >
                                                <span className={`${style.rankNum} ${idx < 3 ? style.rankTop : ''}`}>
                                                    {idx + 1}
                                                </span>
                                                {item.coverAlbumId ? (
                                                    <img
                                                        src={`/file/album_cover/${encodeURIComponent(item.coverAlbumId)}`}
                                                        alt={item.artist}
                                                        className={style.rankCover}
                                                        style={{ borderRadius: '50%' }}
                                                    />
                                                ) : (
                                                    <div className={style.rankCover} style={{ borderRadius: '50%' }} />
                                                )}
                                                <div className={style.rankInfo}>
                                                    <div className={style.rankTitle}>{item.artist}</div>
                                                    <div className={style.rankSub}>
                                                        {item.uniqueSongs} 首歌曲 · {formatDurationZh(item.playedMs)}
                                                    </div>
                                                </div>
                                                <span className={style.rankCount}>{item.playCount} 次</span>
                                            </div>
                                        )
                                    }
                                    return (
                                        <div
                                            key={item.albumId || item.album}
                                            className={style.rankRow}
                                            style={idx === 0 ? { borderTop: 'none' } : undefined}
                                            onClick={() => {
                                                if (item.albumId) {
                                                    navi(ROUTES.ALBUM_DETAIL.replace(':albumId', item.albumId))
                                                }
                                            }}
                                        >
                                            <span className={`${style.rankNum} ${idx < 3 ? style.rankTop : ''}`}>
                                                {idx + 1}
                                            </span>
                                            {item.albumId ? (
                                                <img
                                                    src={`/file/album_cover/${encodeURIComponent(item.albumId)}`}
                                                    alt={item.album}
                                                    className={style.rankCover}
                                                />
                                            ) : (
                                                <div className={style.rankCover} />
                                            )}
                                            <div className={style.rankInfo}>
                                                <div className={style.rankTitle}>{item.album}</div>
                                                <div className={style.rankSub}>
                                                    {item.artist} · {formatDurationZh(item.playedMs)}
                                                </div>
                                            </div>
                                            <span className={style.rankCount}>{item.playCount} 次</span>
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
