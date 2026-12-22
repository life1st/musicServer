import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import Navibar from '../Components/Navibar'
import { toast } from '../Components/ModalBox/Toast'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import { ROUTES } from '../consts'
import {
    formatDurationZh,
    getRecommendationsOverview,
    getStatsOverview,
    pinRecommendation,
    unpinRecommendation,
} from '../API/analyticsApi'
import type { StatsOverview, UnifiedPlaylist } from '../../types/analytics'
import * as style from './styles/Analytics.module.less'

const { useEffect, useState, useCallback } = React

function getRecommendationPath(playlist: UnifiedPlaylist): string {
    const slug = playlist.scene
        ? `rec-${playlist.scene}`
        : playlist.id.replace(/:/g, '-').replace(/\s+/g, '')
    return ROUTES.PLAYLIST.replace(':id', slug)
}

const Recommendations: React.FC = () => {
    const navi = useNavigate()
    const setPlaying = useSetAtom(playingState)
    const { isWideScreen } = useAtomValue(globalData)
    const [list, setList] = useState<UnifiedPlaylist[]>([])
    const [stats7d, setStats7d] = useState<StatsOverview | null>(null)
    const [loading, setLoading] = useState(true)
    const [pendingScene, setPendingScene] = useState<string | null>(null)

    const loadAll = useCallback(async () => {
        setLoading(true)
        try {
            const [recList, ov] = await Promise.all([
                getRecommendationsOverview(),
                getStatsOverview('7d').catch(() => null),
            ])
            setList(recList)
            setStats7d(ov)
        } catch {
            toast({ text: '加载推荐歌单失败' })
        } finally {
            setLoading(false)
        }
    }, [])

    useEffect(() => {
        void loadAll()
    }, [loadAll])

    const handleTogglePin = async (playlist: UnifiedPlaylist) => {
        if (!playlist.scene || pendingScene) return
        setPendingScene(playlist.scene)
        try {
            if (playlist.pinned) {
                await unpinRecommendation(playlist.scene)
                toast({ text: `已取消收藏「${playlist.name}」` })
            } else {
                await pinRecommendation(playlist.scene)
                toast({ text: `已收藏「${playlist.name}」到首页` })
            }
            const next = await getRecommendationsOverview()
            setList(next)
        } catch {
            toast({ text: '操作失败' })
        } finally {
            setPendingScene(null)
        }
    }

    const handlePlay = (playlist: UnifiedPlaylist) => {
        const songs = playlist.songs || []
        if (songs.length === 0) {
            navi(getRecommendationPath(playlist))
            return
        }
        setPlaying({ list: songs, curIndex: 0 })
        if (!isWideScreen) {
            navi(ROUTES.PLAYING)
        }
    }

    const statsSummary =
        stats7d && stats7d.effectivePlays > 0
            ? `近 7 天听歌 ${formatDurationZh(stats7d.totalPlayedMs)} · 播放 ${stats7d.effectivePlays} 次 · 活跃 ${stats7d.activeDays} 天`
            : '查看听歌时长、24 小时时段偏好、常听榜单与年度回顾'

    return (
        <div className={style.pageWrap}>
            <Navibar title="推荐与统计" />
            <div className={style.pageInner}>
                <div className={style.statsEntryCard}>
                    <div className={style.statsEntryMain} onClick={() => navi(ROUTES.STATS)}>
                        <div className={style.statsEntryIcon}>📊</div>
                        <div className={style.pinnedInfo}>
                            <div className={style.sectionTitle} style={{ fontSize: 16 }}>
                                听歌统计
                            </div>
                            <div className={style.pinnedSub} style={{ marginTop: 3 }}>
                                {statsSummary}
                            </div>
                        </div>
                        <span style={{ color: '#999', fontSize: 14 }}>→</span>
                    </div>
                    <div className={style.statsQuickRow}>
                        <button
                            type="button"
                            className={style.statsQuickPill}
                            onClick={() => navi(ROUTES.STATS_HISTORY)}
                        >
                            播放历史
                        </button>
                        <button
                            type="button"
                            className={style.statsQuickPill}
                            onClick={() => navi(ROUTES.STATS_REPORT)}
                        >
                            月度 / 年度报告
                        </button>
                        <button
                            type="button"
                            className={style.statsQuickPill}
                            onClick={() => navi(ROUTES.SEMANTICS_MAINTENANCE)}
                        >
                            语义标签维护
                        </button>
                    </div>
                </div>

                <div className={style.sectionHeader} style={{ marginBottom: 0 }}>
                    <span className={style.sectionTitle}>全部推荐歌单</span>
                    <span className={style.sectionHint}>收藏后将固定展示在首页</span>
                </div>

                {loading ? (
                    <div className={style.emptyText}>加载中...</div>
                ) : list.length === 0 ? (
                    <div className={style.emptyText}>暂无推荐歌单</div>
                ) : (
                    <div className={style.hubList}>
                        {list.map((playlist) => {
                            const coverAlbumId = playlist.songs?.find((s) => s.albumId)?.albumId
                            const count = playlist.songs?.length ?? playlist.musicIds.length
                            const busy = pendingScene === playlist.scene
                            return (
                                <div key={playlist.id} className={style.hubCard}>
                                    <div
                                        className={style.hubMain}
                                        onClick={() => navi(getRecommendationPath(playlist))}
                                    >
                                        <div className={style.hubCover}>
                                            {coverAlbumId ? (
                                                <img
                                                    src={`/file/album_cover/${encodeURIComponent(coverAlbumId)}`}
                                                    alt={playlist.name}
                                                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                                />
                                            ) : (
                                                '♪'
                                            )}
                                        </div>
                                        <div className={style.pinnedInfo}>
                                            <div className={style.pinnedTitleLine}>
                                                <span className={style.pinnedTitle}>{playlist.name}</span>
                                                {playlist.pinned ? (
                                                    <span className={style.badge}>已固定首页</span>
                                                ) : null}
                                            </div>
                                            <div className={style.pinnedSub} style={{ marginTop: 3 }}>
                                                {playlist.description || `${count} 首歌曲`}
                                            </div>
                                            <div className={style.sectionHint} style={{ marginTop: 3 }}>
                                                {count} 首歌曲
                                            </div>
                                        </div>
                                    </div>
                                    <div className={style.hubActions}>
                                        <button
                                            type="button"
                                            className={style.ghostBtn}
                                            disabled={busy}
                                            onClick={() => void handleTogglePin(playlist)}
                                        >
                                            {playlist.pinned ? '已收藏' : '收藏'}
                                        </button>
                                        <button
                                            type="button"
                                            className={style.primaryBtn}
                                            onClick={() => handlePlay(playlist)}
                                        >
                                            播放
                                        </button>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                )}
            </div>
        </div>
    )
}

export default Recommendations
