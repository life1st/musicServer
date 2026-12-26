import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import { libraryRefreshKeyAtom } from '../model/settings'
import { ROUTES } from '../consts'
import {
    getPinnedRecommendations,
    getRecommendationsOverview,
    unpinRecommendation,
} from '../API/analyticsApi'
import { toast } from './ModalBox/Toast'
import type { UnifiedPlaylist } from '../../types/analytics'
import {
    dedupeRecommendationsFetch,
    getRecommendationsCache,
    invalidateRecommendationsCache,
    setRecommendationsCache,
} from '../utils/libraryCache'

const { useEffect, useState, useCallback } = React

function getRecommendationPath(playlist: UnifiedPlaylist): string {
    const slug = playlist.scene
        ? `rec-${playlist.scene}`
        : playlist.id.replace(/:/g, '-').replace(/\s+/g, '')
    return ROUTES.PLAYLIST.replace(':id', slug)
}

export const RecommendationsHomeSection: React.FC = () => {
    const navi = useNavigate()
    const setPlaying = useSetAtom(playingState)
    const { isWideScreen } = useAtomValue(globalData)
    const refreshKey = useAtomValue(libraryRefreshKeyAtom)
    const initialCache = getRecommendationsCache(refreshKey)
    const [recommendations, setRecommendations] = useState<UnifiedPlaylist[]>(
        () => initialCache?.entry.recommendations ?? [],
    )
    const [pinned, setPinned] = useState<UnifiedPlaylist[]>(
        () => initialCache?.entry.pinned ?? [],
    )

    const loadData = useCallback(async (force = false) => {
        if (!force) {
            const cached = getRecommendationsCache(refreshKey)
            if (cached) {
                setRecommendations(cached.entry.recommendations)
                setPinned(cached.entry.pinned)
                if (cached.fresh) return
            }
        }
        try {
            const entry = await dedupeRecommendationsFetch(async () => {
                const [ov, pinList] = await Promise.all([
                    getRecommendationsOverview(),
                    getPinnedRecommendations(),
                ])
                const nextEntry = {
                    recommendations: ov,
                    pinned: pinList,
                    refreshKey,
                    fetchedAt: Date.now(),
                }
                setRecommendationsCache(nextEntry)
                return nextEntry
            })
            if (entry) {
                setRecommendations(entry.recommendations)
                setPinned(entry.pinned)
            }
        } catch (err) {
            console.warn('[RecommendationsHomeSection] load failed:', err)
        }
    }, [refreshKey])

    useEffect(() => {
        void loadData()
    }, [loadData])

    const handleQuickPlay = (e: React.MouseEvent, playlist: UnifiedPlaylist) => {
        e.stopPropagation()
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

    const handleUnpin = async (e: React.MouseEvent, playlist: UnifiedPlaylist) => {
        e.stopPropagation()
        if (!playlist.scene) return
        try {
            await unpinRecommendation(playlist.scene)
            toast({ text: `已取消固定「${playlist.name}」` })
            invalidateRecommendationsCache()
            await loadData(true)
        } catch {
            toast({ text: '取消收藏失败' })
        }
    }

    if (recommendations.length === 0 && pinned.length === 0) {
        return null
    }

    return (
        <div className="w-full max-w-full min-w-0 box-border">
            {recommendations.length > 0 ? (
                <div className="w-full max-w-full min-w-0 box-border px-4 pt-3 pb-1.5">
                    <div className="flex items-center justify-between mb-[10px]">
                        <span className="text-[16px] font-bold text-text">为你推荐</span>
                        <button
                            type="button"
                            className="border-0 bg-transparent text-accent text-[13px] font-semibold cursor-pointer px-1 py-0.5 hover:opacity-85"
                            onClick={() => navi(ROUTES.RECOMMENDATIONS)}
                        >
                            更多 →
                        </button>
                    </div>
                    <div className="flex flex-nowrap gap-3 w-full max-w-full min-w-0 overflow-x-auto overflow-y-hidden [-webkit-overflow-scrolling:touch] pb-2 box-border">
                        {recommendations.map((playlist) => {
                            const coverAlbumId = playlist.songs?.find((s) => s.albumId)?.albumId
                            const count = playlist.songs?.length ?? playlist.musicIds.length
                            return (
                                <div
                                    key={playlist.id}
                                    className="flex-[0_0_138px] w-[138px] min-w-[138px] max-w-[138px] box-border overflow-hidden flex flex-col gap-1.5 cursor-pointer"
                                    onClick={() => navi(getRecommendationPath(playlist))}
                                >
                                    <div className="relative w-[138px] h-[138px] rounded-[var(--radius-md)] overflow-hidden bg-surface-elevated border border-border">
                                        {coverAlbumId ? (
                                            <img
                                                src={`/file/album_cover/${encodeURIComponent(coverAlbumId)}`}
                                                alt={playlist.name}
                                                className="w-full h-full object-cover block"
                                            />
                                        ) : (
                                            <div className="w-full h-full flex items-center justify-center text-[28px] text-accent bg-accent-soft">
                                                ♪
                                            </div>
                                        )}
                                        {playlist.pinned ? (
                                            <span className="absolute top-[7px] left-[7px] text-[10px] font-semibold px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-badge-overlay text-text">
                                                已收藏
                                            </span>
                                        ) : null}
                                        {count > 0 ? (
                                            <button
                                                type="button"
                                                className="absolute right-2 bottom-2 w-[30px] h-[30px] rounded-full border-0 bg-accent text-white text-[12px] cursor-pointer flex items-center justify-center shadow-[var(--shadow-sm)] transition-[transform,opacity] duration-150 hover:scale-[1.06]"
                                                title="播放全部"
                                                onClick={(e) => handleQuickPlay(e, playlist)}
                                            >
                                                ▶
                                            </button>
                                        ) : null}
                                    </div>
                                    <div className="w-full text-[14px] font-semibold text-text truncate">
                                        {playlist.name}
                                    </div>
                                    <div className="w-full text-[12px] leading-[1.4] min-h-[2.8em] text-text-secondary whitespace-normal break-words overflow-hidden text-ellipsis line-clamp-2">
                                        {playlist.description || `${count} 首歌曲`}
                                    </div>
                                </div>
                            )
                        })}
                        <div
                            className="flex-[0_0_138px] w-[138px] min-w-[138px] max-w-[138px] h-[202px] rounded-[var(--radius-md)] border border-dashed border-accent bg-accent-soft flex flex-col items-center justify-center gap-2 p-3 box-border cursor-pointer text-center transition-opacity duration-150 hover:opacity-90"
                            onClick={() => navi(ROUTES.RECOMMENDATIONS)}
                        >
                            <div className="text-[22px] text-accent">✦</div>
                            <div className="text-[14px] font-bold text-text">更多推荐</div>
                            <div className="text-[11px] text-text-secondary leading-[1.4]">
                                全部推荐歌单与听歌统计
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {pinned.length > 0 ? (
                <div className="px-4 pt-1 pb-1.5">
                    <div className="flex items-center justify-between mb-1">
                        <span className="text-[14px] font-bold text-text">收藏的推荐</span>
                    </div>
                    {pinned.map((playlist) => {
                        const coverAlbumId = playlist.songs?.find((s) => s.albumId)?.albumId
                        const count = playlist.songs?.length ?? playlist.musicIds.length
                        return (
                            <div
                                key={playlist.id}
                                className="h-[50px] flex items-center gap-[10px] border-b border-border cursor-pointer transition-colors duration-150 hover:bg-surface-elevated"
                                onClick={() => navi(getRecommendationPath(playlist))}
                            >
                                <div className="w-[34px] h-[34px] rounded-[var(--radius-xs)] overflow-hidden shrink-0 bg-accent-soft flex items-center justify-center text-accent text-[14px]">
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
                                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-accent-soft text-accent shrink-0">
                                            推荐
                                        </span>
                                    </div>
                                    <div className="text-[12px] text-text-secondary truncate">
                                        {playlist.description
                                            ? `${count} 首 · ${playlist.description}`
                                            : `${count} 首歌曲`}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className="border border-border bg-surface-elevated text-text rounded-[var(--radius-sm)] px-[10px] py-[5px] text-[12px] font-medium cursor-pointer shrink-0 transition-[border-color,color] duration-150 hover:border-accent hover:text-accent"
                                    onClick={(e) => void handleUnpin(e, playlist)}
                                >
                                    取消固定
                                </button>
                            </div>
                        )
                    })}
                </div>
            ) : null}
        </div>
    )
}
