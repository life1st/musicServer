import * as React from 'react'
import cls from 'classnames'
import dayJs from 'dayjs'
import { useParams, useNavigate } from 'react-router-dom'
import { useSetAtom } from 'jotai'
import { playingState } from '../model/playing'
import { getPlaylist, deletePlaylist, createPlaylist, addMusicToPlaylist } from '../API/playlistApi'
import {
    getRecommendationPlaylist,
    pinRecommendation,
    unpinRecommendation,
} from '../API/analyticsApi'
import { Playlist as IPlaylist } from '../../types/Playlist'
import type { RecommendationScene, UnifiedPlaylist } from '../../types/analytics'
import { EndFix } from '../Components/Scroller'
import Songlist from '../Components/Songlist'
import Navibar from '../Components/Navibar'
import Cover from '../Components/Cover'
import { Svg } from '../Components/Svg'
import { toast } from '../Components/ModalBox/Toast'
import relativeTime from 'dayjs/plugin/relativeTime'
dayJs.extend(relativeTime)

const { useEffect, useState, useCallback, useMemo } = React

const REC_SCENES = new Set<RecommendationScene>([
    'daily',
    'top_played',
    'rediscover',
    'time_slot',
    'energy_boost',
    'unheard_explore',
    'hidden_gems',
])

function parseRecScene(rawId?: string): RecommendationScene | null {
    if (!rawId) return null
    const decoded = decodeURIComponent(rawId).trim()
    if (decoded.startsWith('rec:')) {
        const scene = decoded.slice(4).trim() as RecommendationScene
        return REC_SCENES.has(scene) ? scene : null
    }
    if (decoded.startsWith('rec-')) {
        const scene = decoded.slice(4).trim() as RecommendationScene
        return REC_SCENES.has(scene) ? scene : null
    }
    return null
}

const Playlist = () => {
    const { id } = useParams()
    const recScene = useMemo(() => parseRecScene(id), [id])
    const isRecommended = recScene !== null

    const [playlist, setPlaylist] = useState<IPlaylist | null>(null)
    const [recPlaylist, setRecPlaylist] = useState<UnifiedPlaylist | null>(null)
    const [topRange, setTopRange] = useState<'7d' | '30d' | 'all'>('30d')
    const [pinning, setPinning] = useState(false)
    const [refreshing, setRefreshing] = useState(false)
    const [saving, setSaving] = useState(false)

    const setPlaying = useSetAtom(playingState)
    const naviTo = useNavigate()

    const fetchData = useCallback(async (forceRefresh = false) => {
        if (!id) return
        try {
            if (recScene) {
                const data = await getRecommendationPlaylist(recScene, {
                    range: recScene === 'top_played' ? topRange : undefined,
                    refresh: forceRefresh,
                })
                setRecPlaylist(data)
            } else {
                const { status, data } = await getPlaylist(id)
                if (status === 200 && data && typeof data === 'object') {
                    setPlaylist(data)
                }
            }
        } catch (err) {
            console.warn('[PlaylistDetail] failed to load playlist:', err)
        }
    }, [id, recScene, topRange])

    useEffect(() => {
        void fetchData(false)
    }, [fetchData])

    const songs = isRecommended ? (recPlaylist?.songs || []) : (playlist?.songs || [])
    const coverId = isRecommended
        ? recPlaylist?.songs?.find((s) => s.albumId)?.albumId
        : playlist?.coverId

    const handleItemClick = (_music, i: number) => {
        if (songs.length === 0) return
        setPlaying({
            list: songs,
            curIndex: i,
        })
    }

    const handleDel = async () => {
        if (!playlist?.id) return
        const { status, data } = await deletePlaylist(playlist.id)
        if (status === 200 && data.isDelete) {
            toast({ text: '已删除歌单' })
            naviTo(-1)
        }
    }

    const handleTogglePin = async () => {
        if (!recScene || !recPlaylist || pinning) return
        setPinning(true)
        try {
            if (recPlaylist.pinned) {
                await unpinRecommendation(recScene)
                setRecPlaylist({ ...recPlaylist, pinned: false })
                toast({ text: `已取消收藏「${recPlaylist.name}」` })
            } else {
                await pinRecommendation(recScene)
                setRecPlaylist({ ...recPlaylist, pinned: true })
                toast({ text: `已收藏「${recPlaylist.name}」到首页` })
            }
        } catch {
            toast({ text: '操作失败' })
        } finally {
            setPinning(false)
        }
    }

    const handleRefreshRec = async () => {
        if (!recScene || refreshing) return
        setRefreshing(true)
        try {
            await fetchData(true)
            toast({ text: '已为你换一批推荐歌曲' })
        } finally {
            setRefreshing(false)
        }
    }

    const handleSaveAsUserPlaylist = async () => {
        if (!recPlaylist || songs.length === 0 || saving) return
        setSaving(true)
        try {
            const now = new Date()
            const title = `${recPlaylist.name} (${now.getMonth() + 1}-${now.getDate()})`
            const { data: created } = await createPlaylist({ title })
            if (created?.id) {
                for (const song of songs) {
                    await addMusicToPlaylist(created.id, song.id)
                }
                toast({ text: `已存为歌单「${title}」` })
            }
        } catch {
            toast({ text: '另存为歌单失败' })
        } finally {
            setSaving(false)
        }
    }

    const loaded = isRecommended ? Boolean(recPlaylist) : Boolean(playlist)
    const ghostBtnCls =
        'border border-border bg-surface-elevated text-text rounded-[var(--radius-sm)] px-[10px] py-[5px] text-[12px] font-medium cursor-pointer shrink-0 transition-[border-color,color] duration-150 hover:border-accent hover:text-accent'

    return (
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden bg-bg">
            <Navibar title={isRecommended ? recPlaylist?.name || '推荐歌单' : playlist?.title || '歌单详情'} />
            {loaded ? (
                <Songlist
                    startNode={(
                        <div className="pb-[10px]">
                            <div className="flex justify-start items-center gap-4 px-5 py-[18px] bg-surface border-b border-border">
                                <Cover
                                    src={coverId ? `/file/album_cover/${coverId}` : ''}
                                    className="w-24 h-24 rounded-[var(--radius-md)] object-cover bg-surface-elevated border border-border shadow-[var(--shadow-sm)] shrink-0"
                                />
                                <div className="min-h-24 self-start flex flex-col flex-1 min-w-0 h-auto">
                                    <div className="text-[22px] font-bold text-text leading-[1.3] mb-1.5 truncate">
                                        {isRecommended ? recPlaylist?.name : playlist?.title}
                                        {isRecommended ? (
                                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-[var(--radius-xs)] bg-accent-soft text-accent shrink-0 ml-2 align-middle">
                                                推荐歌单
                                            </span>
                                        ) : null}
                                    </div>
                                    {isRecommended && recPlaylist?.description ? (
                                        <div className="text-[12px] text-text-secondary mb-1">
                                            {recPlaylist.description}
                                        </div>
                                    ) : null}
                                    <div className="text-[12px] text-text-secondary">
                                        {songs.length} 首歌曲
                                        {!isRecommended && playlist?.updateTime
                                            ? ` · ${dayJs(playlist.updateTime).fromNow()}`
                                            : ''}
                                    </div>
                                    {!isRecommended ? (
                                        <div className="mt-2 pt-2">
                                            <Svg
                                                src={require('../imgs/ic-delete.svg')}
                                                className="w-[30px] h-[30px] p-1.5 box-border rounded-full text-text-secondary cursor-pointer transition-colors duration-150 hover:bg-danger-soft hover:text-danger"
                                                onClick={handleDel}
                                            />
                                        </div>
                                    ) : null}
                                </div>
                            </div>

                            {isRecommended ? (
                                <div className="px-5 pt-[10px]">
                                    {recScene === 'top_played' ? (
                                        <div className="flex gap-2 overflow-x-auto pb-0.5 mb-2">
                                            {(
                                                [
                                                    { key: '7d', label: '近 7 天' },
                                                    { key: '30d', label: '近 30 天' },
                                                    { key: 'all', label: '全部时间' },
                                                ] as const
                                            ).map((opt) => (
                                                <button
                                                    key={opt.key}
                                                    type="button"
                                                    className={cls(
                                                        'border rounded-[var(--radius-sm)] px-3 py-1.5 text-[13px] cursor-pointer whitespace-nowrap transition-[border-color,color,background-color] duration-150',
                                                        topRange === opt.key
                                                            ? 'border-accent bg-accent-soft text-accent font-semibold'
                                                            : 'border-border bg-surface text-text-secondary font-medium hover:text-text'
                                                    )}
                                                    onClick={() => setTopRange(opt.key)}
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                    ) : null}
                                    <div className="flex flex-wrap gap-2 mt-2">
                                        <button
                                            type="button"
                                            className="border-0 bg-accent text-white rounded-[var(--radius-sm)] px-[14px] py-2 text-[13px] font-semibold cursor-pointer transition-opacity duration-150 hover:opacity-90"
                                            onClick={() => {
                                                if (songs.length > 0) setPlaying({ list: songs, curIndex: 0 })
                                            }}
                                        >
                                            播放全部
                                        </button>
                                        <button
                                            type="button"
                                            className={ghostBtnCls}
                                            disabled={pinning}
                                            onClick={() => void handleTogglePin()}
                                        >
                                            {recPlaylist?.pinned ? '已收藏到首页' : '收藏到首页'}
                                        </button>
                                        {recPlaylist?.refreshable ? (
                                            <button
                                                type="button"
                                                className={ghostBtnCls}
                                                disabled={refreshing}
                                                onClick={() => void handleRefreshRec()}
                                            >
                                                {refreshing ? '刷新中...' : '换一批'}
                                            </button>
                                        ) : null}
                                        {songs.length > 0 ? (
                                            <button
                                                type="button"
                                                className={ghostBtnCls}
                                                disabled={saving}
                                                onClick={() => void handleSaveAsUserPlaylist()}
                                            >
                                                {saving ? '保存中...' : '另存为普通歌单'}
                                            </button>
                                        ) : null}
                                    </div>
                                </div>
                            ) : null}
                        </div>
                    )}
                    list={songs}
                    onItemClick={(item, i) => { handleItemClick(item, i) }}
                />
            ) : (
                <EndFix showLoading={true} hasMore={true} />
            )}
        </div>
    )
}

export default Playlist
