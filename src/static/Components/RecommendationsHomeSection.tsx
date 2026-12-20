import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import { ROUTES } from '../consts'
import {
    getPinnedRecommendations,
    getRecommendationsOverview,
    unpinRecommendation,
} from '../API/analyticsApi'
import { toast } from './ModalBox/Toast'
import type { UnifiedPlaylist } from '../../types/analytics'
import * as style from '../Pages/styles/Analytics.module.less'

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
    const [recommendations, setRecommendations] = useState<UnifiedPlaylist[]>([])
    const [pinned, setPinned] = useState<UnifiedPlaylist[]>([])

    const loadData = useCallback(async () => {
        try {
            const [ov, pinList] = await Promise.all([
                getRecommendationsOverview(),
                getPinnedRecommendations(),
            ])
            setRecommendations(ov)
            setPinned(pinList)
        } catch (err) {
            console.warn('[RecommendationsHomeSection] load failed:', err)
        }
    }, [])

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
            await loadData()
        } catch {
            toast({ text: '取消收藏失败' })
        }
    }

    if (recommendations.length === 0 && pinned.length === 0) {
        return null
    }

    return (
        <div className={style.homeRoot}>
            {recommendations.length > 0 ? (
                <div className={style.homeSection}>
                    <div className={style.sectionHeader}>
                        <span className={style.sectionTitle}>为你推荐</span>
                        <button
                            type="button"
                            className={style.moreBtn}
                            onClick={() => navi(ROUTES.RECOMMENDATIONS)}
                        >
                            更多 →
                        </button>
                    </div>
                    <div className={style.cardStrip}>
                        {recommendations.map((playlist) => {
                            const coverAlbumId = playlist.songs?.find((s) => s.albumId)?.albumId
                            const count = playlist.songs?.length ?? playlist.musicIds.length
                            return (
                                <div
                                    key={playlist.id}
                                    className={style.recCard}
                                    onClick={() => navi(getRecommendationPath(playlist))}
                                >
                                    <div className={style.recCardCoverWrap}>
                                        {coverAlbumId ? (
                                            <img
                                                src={`/file/album_cover/${encodeURIComponent(coverAlbumId)}`}
                                                alt={playlist.name}
                                                className={style.recCardCover}
                                            />
                                        ) : (
                                            <div className={style.recCardFallback}>♪</div>
                                        )}
                                        {playlist.pinned ? (
                                            <span className={style.recPinBadge}>已收藏</span>
                                        ) : null}
                                        {count > 0 ? (
                                            <button
                                                type="button"
                                                className={style.recPlayBtn}
                                                title="播放全部"
                                                onClick={(e) => handleQuickPlay(e, playlist)}
                                            >
                                                ▶
                                            </button>
                                        ) : null}
                                    </div>
                                    <div className={style.recCardTitle}>{playlist.name}</div>
                                    <div className={style.recCardSub}>
                                        {playlist.description || `${count} 首歌曲`}
                                    </div>
                                </div>
                            )
                        })}
                        <div
                            className={style.moreCard}
                            onClick={() => navi(ROUTES.RECOMMENDATIONS)}
                        >
                            <div style={{ fontSize: 22, color: '#4b6bfb' }}>✦</div>
                            <div className={style.moreCardTitle}>更多推荐</div>
                            <div className={style.moreCardSub}>全部推荐歌单与听歌统计</div>
                        </div>
                    </div>
                </div>
            ) : null}

            {pinned.length > 0 ? (
                <div className={style.pinnedSection}>
                    <div className={style.sectionHeader} style={{ marginBottom: 4 }}>
                        <span className={style.sectionTitle} style={{ fontSize: 14 }}>
                            收藏的推荐
                        </span>
                    </div>
                    {pinned.map((playlist) => {
                        const coverAlbumId = playlist.songs?.find((s) => s.albumId)?.albumId
                        const count = playlist.songs?.length ?? playlist.musicIds.length
                        return (
                            <div
                                key={playlist.id}
                                className={style.pinnedRow}
                                onClick={() => navi(getRecommendationPath(playlist))}
                            >
                                <div className={style.pinnedCover}>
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
                                        <span className={style.badge}>推荐</span>
                                    </div>
                                    <div className={style.pinnedSub}>
                                        {playlist.description
                                            ? `${count} 首 · ${playlist.description}`
                                            : `${count} 首歌曲`}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    className={style.ghostBtn}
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
