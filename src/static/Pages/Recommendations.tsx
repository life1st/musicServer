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
        <div className="flex flex-col flex-1 min-h-0 overflow-y-auto [-webkit-overflow-scrolling:touch] pb-8 bg-bg">
            <Navibar title="推荐与统计" />
            <div className="px-4 pt-[14px] pb-7 flex flex-col gap-[14px]">
                <div className="bg-surface border border-border rounded-[var(--radius-lg)] overflow-hidden">
                    <div
                        className="flex items-center gap-3 p-[14px] cursor-pointer"
                        onClick={() => navi(ROUTES.STATS)}
                    >
                        <div className="w-[44px] h-[44px] rounded-[var(--radius-md)] bg-accent-soft text-accent flex items-center justify-center text-[20px] shrink-0">
                            📊
                        </div>
                        <div className="flex-1 min-w-0">
                            <div className="text-[16px] font-bold text-text">听歌统计</div>
                            <div className="text-[12px] text-text-secondary truncate mt-[3px]">
                                {statsSummary}
                            </div>
                        </div>
                        <span className="text-text-muted text-[14px]">→</span>
                    </div>
                    <div className="flex gap-[10px] px-[14px] pb-3">
                        <button
                            type="button"
                            className="flex-1 border-0 bg-accent-soft text-accent rounded-[var(--radius-sm)] px-[10px] py-2 text-[12px] font-semibold cursor-pointer transition-opacity duration-150 hover:opacity-[0.88]"
                            onClick={() => navi(ROUTES.STATS_HISTORY)}
                        >
                            播放历史
                        </button>
                        <button
                            type="button"
                            className="flex-1 border-0 bg-accent-soft text-accent rounded-[var(--radius-sm)] px-[10px] py-2 text-[12px] font-semibold cursor-pointer transition-opacity duration-150 hover:opacity-[0.88]"
                            onClick={() => navi(ROUTES.STATS_REPORT)}
                        >
                            月度 / 年度报告
                        </button>
                    </div>
                </div>

                <div className="flex items-center justify-between">
                    <span className="text-[16px] font-bold text-text">全部推荐歌单</span>
                    <span className="text-[12px] text-text-muted">收藏后将固定展示在首页</span>
                </div>

                {loading ? (
                    <div className="text-center text-text-muted text-[14px] py-10 px-3">加载中...</div>
                ) : list.length === 0 ? (
                    <div className="text-center text-text-muted text-[14px] py-10 px-3">暂无推荐歌单</div>
                ) : (
                    <div className="flex flex-col gap-[10px]">
                        {list.map((playlist) => {
                            const coverAlbumId = playlist.songs?.find((s) => s.albumId)?.albumId
                            const count = playlist.songs?.length ?? playlist.musicIds.length
                            const busy = pendingScene === playlist.scene
                            return (
                                <div
                                    key={playlist.id}
                                    className="flex items-center gap-3 bg-surface border border-border rounded-[var(--radius-md)] p-3"
                                >
                                    <div
                                        className="flex-1 min-w-0 flex items-center gap-3 cursor-pointer"
                                        onClick={() => navi(getRecommendationPath(playlist))}
                                    >
                                        <div className="w-[58px] h-[58px] rounded-[var(--radius-sm)] overflow-hidden shrink-0 bg-accent-soft flex items-center justify-center text-accent text-[22px]">
                                            {coverAlbumId ? (
                                                <img
                                                    src={`/file/album_cover/${encodeURIComponent(coverAlbumId)}`}
                                                    alt={playlist.name}
                                                    className="w-full h-full object-cover"
                                                />
                                            ) : (
                                                '♪'
                                            )}
                                        </div>
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-1.5">
                                                <span className="text-[15px] font-semibold text-text truncate">
                                                    {playlist.name}
                                                </span>
                                                {playlist.pinned ? (
                                                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-accent-soft text-accent shrink-0">
                                                        已固定首页
                                                    </span>
                                                ) : null}
                                            </div>
                                            <div className="text-[12px] text-text-secondary truncate mt-[3px]">
                                                {playlist.description || `${count} 首歌曲`}
                                            </div>
                                            <div className="text-[12px] text-text-muted mt-[3px]">
                                                {count} 首歌曲
                                            </div>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                        <button
                                            type="button"
                                            className="border border-border bg-surface-elevated text-text rounded-[var(--radius-sm)] px-[10px] py-[5px] text-[12px] font-medium cursor-pointer shrink-0 transition-[border-color,color] duration-150 hover:border-accent hover:text-accent"
                                            disabled={busy}
                                            onClick={() => void handleTogglePin(playlist)}
                                        >
                                            {playlist.pinned ? '已收藏' : '收藏'}
                                        </button>
                                        <button
                                            type="button"
                                            className="border-0 bg-accent text-white rounded-[var(--radius-sm)] px-[14px] py-2 text-[13px] font-semibold cursor-pointer transition-opacity duration-150 hover:opacity-90"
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
