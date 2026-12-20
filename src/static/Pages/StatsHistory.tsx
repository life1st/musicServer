import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import Navibar from '../Components/Navibar'
import { toast } from '../Components/ModalBox/Toast'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import { ROUTES } from '../consts'
import { clearPlayEvents, deletePlayEvent, getPlayEvents } from '../API/analyticsApi'
import type { HydratedPlayEvent } from '../../types/analytics'
import * as style from './styles/Analytics.module.less'

const { useEffect, useState, useCallback } = React
const PAGE_LIMIT = 30

function formatClock(ts: number): string {
    const d = new Date(ts)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function formatPlayedSec(ms: number): string {
    const sec = Math.max(0, Math.round(ms / 1000))
    const m = Math.floor(sec / 60)
    const s = sec % 60
    return m > 0 ? `${m}分${s}秒` : `${s}秒`
}

const StatsHistory: React.FC = () => {
    const navi = useNavigate()
    const setPlaying = useSetAtom(playingState)
    const { isWideScreen } = useAtomValue(globalData)

    const [events, setEvents] = useState<HydratedPlayEvent[]>([])
    const [total, setTotal] = useState(0)
    const [page, setPage] = useState(0)
    const [loading, setLoading] = useState(true)
    const [loadingMore, setLoadingMore] = useState(false)
    const [clearing, setClearing] = useState(false)

    const fetchPage = useCallback(async (targetPage: number, append: boolean) => {
        if (append) setLoadingMore(true)
        else setLoading(true)
        try {
            const res = await getPlayEvents({ page: targetPage, limit: PAGE_LIMIT })
            setTotal(res.total)
            setPage(targetPage)
            setEvents((prev) => (append ? [...prev, ...res.list] : res.list))
        } catch {
            toast({ text: '加载播放历史失败' })
        } finally {
            setLoading(false)
            setLoadingMore(false)
        }
    }, [])

    useEffect(() => {
        void fetchPage(0, false)
    }, [fetchPage])

    const handleDelete = async (ev: HydratedPlayEvent) => {
        try {
            await deletePlayEvent(ev.id)
            setEvents((prev) => prev.filter((item) => item.id !== ev.id))
            setTotal((t) => Math.max(0, t - 1))
            toast({ text: '已删除该条播放记录' })
        } catch {
            toast({ text: '删除失败' })
        }
    }

    const handleClearAll = async () => {
        if (clearing || total === 0) return
        if (!window.confirm('确定要清空当前账号的所有播放历史吗？统计与推荐数据也会同步更新。')) {
            return
        }
        setClearing(true)
        try {
            const res = await clearPlayEvents({ all: true })
            setEvents([])
            setTotal(0)
            toast({ text: `已清空 ${res.deletedCount} 条播放记录` })
        } catch {
            toast({ text: '清空失败' })
        } finally {
            setClearing(false)
        }
    }

    const hasMore = events.length < total

    return (
        <div className={style.pageWrap}>
            <Navibar title="播放历史" />
            <div className={style.pageInner}>
                {total > 0 ? (
                    <div className={style.sectionHeader} style={{ marginBottom: 0 }}>
                        <span className={style.sectionHint}>共 {total} 条播放记录</span>
                        <button
                            type="button"
                            className={style.dangerBtn}
                            disabled={clearing}
                            onClick={() => void handleClearAll()}
                        >
                            {clearing ? '清空中...' : '清空记录'}
                        </button>
                    </div>
                ) : null}

                {loading ? (
                    <div className={style.emptyText}>加载中...</div>
                ) : events.length === 0 ? (
                    <div className={style.emptyText}>暂无播放记录</div>
                ) : (
                    <div>
                        {events.map((item, idx) => {
                            const prevDate = idx > 0 ? events[idx - 1].localDate : null
                            const showDate = item.localDate !== prevDate
                            const music = item.music
                            return (
                                <React.Fragment key={item.id}>
                                    {showDate ? <div className={style.dateHeader}>{item.localDate}</div> : null}
                                    <div className={style.rankRow}>
                                        {music?.albumId || item.albumId ? (
                                            <img
                                                src={`/file/album_cover/${encodeURIComponent(music?.albumId || item.albumId || '')}`}
                                                alt={music?.title || ''}
                                                className={style.rankCover}
                                            />
                                        ) : (
                                            <div className={style.rankCover} />
                                        )}
                                        <div
                                            className={style.rankInfo}
                                            onClick={() => {
                                                if (!music) return
                                                setPlaying({ list: [music], curIndex: 0 })
                                                if (!isWideScreen) navi(ROUTES.PLAYING)
                                            }}
                                        >
                                            <div className={style.rankTitle}>
                                                {music?.title || '已删除或未知歌曲'}
                                            </div>
                                            <div className={style.rankSub}>
                                                {music?.artist || '未知歌手'} · {formatClock(item.startedAt)} · 听{' '}
                                                {formatPlayedSec(item.playedMs)}
                                                {item.isOfflinePlay ? ' · 离线' : ''}
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            className={style.ghostBtn}
                                            onClick={() => void handleDelete(item)}
                                        >
                                            删除
                                        </button>
                                    </div>
                                </React.Fragment>
                            )
                        })}
                        {hasMore ? (
                            <div style={{ textAlign: 'center', marginTop: 14 }}>
                                <button
                                    type="button"
                                    className={style.ghostBtn}
                                    disabled={loadingMore}
                                    onClick={() => void fetchPage(page + 1, true)}
                                >
                                    {loadingMore ? '加载中...' : '加载更多'}
                                </button>
                            </div>
                        ) : null}
                    </div>
                )}
            </div>
        </div>
    )
}

export default StatsHistory
