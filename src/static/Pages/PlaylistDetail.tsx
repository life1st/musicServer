import * as React from 'react'
import * as style from './styles/PlaylistDetail.module.less'
import * as analyticsStyle from './styles/Analytics.module.less'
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

    return (
        <div className={style.pageContainer}>
            <Navibar title={isRecommended ? recPlaylist?.name || '推荐歌单' : playlist?.title || '歌单详情'} />
            {loaded ? (
                <Songlist
                    startNode={(
                        <div style={{ paddingBottom: 10 }}>
                            <div className={style.infoContainer}>
                                <Cover src={coverId ? `/file/album_cover/${coverId}` : ''} className={style.cover} />
                                <div className={style.content} style={{ height: 'auto' }}>
                                    <div className={style.title} style={{ fontSize: 22, marginBottom: 6 }}>
                                        {isRecommended ? recPlaylist?.name : playlist?.title}
                                        {isRecommended ? (
                                            <span className={analyticsStyle.badge} style={{ marginLeft: 8, verticalAlign: 'middle' }}>
                                                推荐歌单
                                            </span>
                                        ) : null}
                                    </div>
                                    {isRecommended && recPlaylist?.description ? (
                                        <div className={style.time} style={{ marginBottom: 4 }}>
                                            {recPlaylist.description}
                                        </div>
                                    ) : null}
                                    <div className={style.time}>
                                        {songs.length} 首歌曲
                                        {!isRecommended && playlist?.updateTime
                                            ? ` · ${dayJs(playlist.updateTime).fromNow()}`
                                            : ''}
                                    </div>
                                    {!isRecommended ? (
                                        <div className={style.oprations} style={{ marginTop: 8 }}>
                                            <Svg
                                                src={require('../imgs/ic-delete.svg')}
                                                className={style.delete}
                                                onClick={handleDel}
                                            />
                                        </div>
                                    ) : null}
                                </div>
                            </div>

                            {isRecommended ? (
                                <div style={{ padding: '10px 20px 0' }}>
                                    {recScene === 'top_played' ? (
                                        <div className={analyticsStyle.pillRow} style={{ marginBottom: 8 }}>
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
                                                    className={`${analyticsStyle.pill} ${
                                                        topRange === opt.key ? analyticsStyle.pillActive : ''
                                                    }`}
                                                    onClick={() => setTopRange(opt.key)}
                                                >
                                                    {opt.label}
                                                </button>
                                            ))}
                                        </div>
                                    ) : null}
                                    <div className={analyticsStyle.recDetailActions}>
                                        <button
                                            type="button"
                                            className={analyticsStyle.primaryBtn}
                                            onClick={() => {
                                                if (songs.length > 0) setPlaying({ list: songs, curIndex: 0 })
                                            }}
                                        >
                                            播放全部
                                        </button>
                                        <button
                                            type="button"
                                            className={analyticsStyle.ghostBtn}
                                            disabled={pinning}
                                            onClick={() => void handleTogglePin()}
                                        >
                                            {recPlaylist?.pinned ? '已收藏到首页' : '收藏到首页'}
                                        </button>
                                        {recPlaylist?.refreshable ? (
                                            <button
                                                type="button"
                                                className={analyticsStyle.ghostBtn}
                                                disabled={refreshing}
                                                onClick={() => void handleRefreshRec()}
                                            >
                                                {refreshing ? '刷新中...' : '换一批'}
                                            </button>
                                        ) : null}
                                        {songs.length > 0 ? (
                                            <button
                                                type="button"
                                                className={analyticsStyle.ghostBtn}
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
