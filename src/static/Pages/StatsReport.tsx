import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import cls from 'classnames'
import Navibar from '../Components/Navibar'
import { toast } from '../Components/ModalBox/Toast'
import { playingState } from '../model/playing'
import { globalData } from '../model/global'
import { ROUTES } from '../consts'
import { createPlaylist, addMusicToPlaylist } from '../API/playlistApi'
import {
    formatDurationZh,
    getReportPeriods,
    getReportSummary,
} from '../API/analyticsApi'
import type { PeriodReportSummary, PeriodReportType } from '../../types/analytics'

const { useEffect, useState, useMemo } = React

const PILL_BASE =
    'border rounded-[var(--radius-sm)] px-3 py-1.5 text-[13px] cursor-pointer whitespace-nowrap transition-[border-color,color,background-color] duration-150'
const PILL_ACTIVE = 'border-accent bg-accent-soft text-accent font-semibold'
const PILL_IDLE = 'border-border bg-surface text-text-secondary font-medium hover:text-text'
const CARD = 'bg-surface border border-border rounded-[var(--radius-md)] p-[14px]'
const RANK_ROW = 'flex items-center gap-[10px] py-[10px] border-t border-border cursor-pointer'
const RANK_COVER = 'w-10 h-10 rounded-[var(--radius-sm)] object-cover shrink-0 bg-surface-elevated border border-border'
const RANK_COVER_ROUND = 'w-10 h-10 rounded-full object-cover shrink-0 bg-surface-elevated border border-border'
const RANK_TITLE = 'text-[14px] font-semibold text-text truncate'
const RANK_SUB = 'text-[12px] text-text-secondary truncate'
const RANK_COUNT = 'text-[12px] font-semibold text-text-secondary shrink-0'
const EMPTY_TEXT = 'text-center text-text-muted text-[14px] py-10 px-3'

const StatsReport: React.FC = () => {
    const navi = useNavigate()
    const setPlaying = useSetAtom(playingState)
    const { isWideScreen } = useAtomValue(globalData)

    const now = useMemo(() => new Date(), [])
    const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    const defaultYear = String(now.getFullYear())

    const [periodType, setPeriodType] = useState<PeriodReportType>('month')
    const [periods, setPeriods] = useState<{ months: string[]; years: string[] }>({
        months: [defaultMonth],
        years: [defaultYear],
    })
    const [selectedPeriod, setSelectedPeriod] = useState(defaultMonth)
    const [report, setReport] = useState<PeriodReportSummary | null>(null)
    const [loading, setLoading] = useState(true)
    const [saving, setSaving] = useState(false)

    useEffect(() => {
        getReportPeriods()
            .then((res) => {
                setPeriods({
                    months: res.months.length ? res.months : [defaultMonth],
                    years: res.years.length ? res.years : [defaultYear],
                })
            })
            .catch(() => {})
    }, [defaultMonth, defaultYear])

    const periodOptions = periodType === 'month' ? periods.months : periods.years

    useEffect(() => {
        if (!periodOptions.includes(selectedPeriod)) {
            setSelectedPeriod(periodOptions[0] || (periodType === 'month' ? defaultMonth : defaultYear))
        }
    }, [periodOptions, selectedPeriod, periodType, defaultMonth, defaultYear])

    useEffect(() => {
        if (!selectedPeriod) return
        let active = true
        setLoading(true)
        getReportSummary(periodType, selectedPeriod)
            .then((res) => {
                if (active) setReport(res)
            })
            .catch(() => {
                if (active) setReport(null)
            })
            .finally(() => {
                if (active) setLoading(false)
            })
        return () => {
            active = false
        }
    }, [periodType, selectedPeriod])

    const playableTopSongs = useMemo(
        () => (report?.topSongs ?? []).map((s) => s.music).filter((m): m is NonNullable<typeof m> => Boolean(m)),
        [report?.topSongs]
    )

    const handleSaveTopPlaylist = async () => {
        if (!report || playableTopSongs.length === 0 || saving) return
        setSaving(true)
        try {
            const title =
                periodType === 'month'
                    ? `${report.periodKey} 月度常听`
                    : `${report.periodKey} 年度常听`
            const { data: created } = await createPlaylist({ title })
            if (created?.id) {
                for (const song of playableTopSongs) {
                    await addMusicToPlaylist(created.id, song.id)
                }
                toast({ text: `已生成歌单「${title}」` })
            }
        } catch {
            toast({ text: '生成歌单失败' })
        } finally {
            setSaving(false)
        }
    }

    return (
        <div className="flex flex-col flex-1 min-h-0 overflow-y-auto [-webkit-overflow-scrolling:touch] pb-8 bg-bg">
            <Navibar title="听歌报告" />
            <div className="px-4 pt-[14px] pb-7 flex flex-col gap-[14px]">
                <div className="flex gap-2 overflow-x-auto pb-0.5">
                    <button
                        type="button"
                        className={cls('flex-1', PILL_BASE, periodType === 'month' ? PILL_ACTIVE : PILL_IDLE)}
                        onClick={() => setPeriodType('month')}
                    >
                        月度报告
                    </button>
                    <button
                        type="button"
                        className={cls('flex-1', PILL_BASE, periodType === 'year' ? PILL_ACTIVE : PILL_IDLE)}
                        onClick={() => setPeriodType('year')}
                    >
                        年度报告
                    </button>
                </div>

                <div className="flex gap-2 overflow-x-auto pb-0.5">
                    {periodOptions.map((key) => (
                        <button
                            key={key}
                            type="button"
                            className={cls(PILL_BASE, selectedPeriod === key ? PILL_ACTIVE : PILL_IDLE)}
                            onClick={() => setSelectedPeriod(key)}
                        >
                            {key}
                        </button>
                    ))}
                </div>

                {loading ? (
                    <div className={EMPTY_TEXT}>加载报告...</div>
                ) : !report || report.effectivePlays === 0 ? (
                    <div className={EMPTY_TEXT}>{selectedPeriod} 暂无足够听歌记录</div>
                ) : (
                    <>
                        <div className={CARD}>
                            <div className="text-[13px] font-semibold text-accent">
                                {periodType === 'month'
                                    ? `${report.periodKey} 月度听歌报告`
                                    : `${report.periodKey} 年度听歌报告`}
                            </div>
                            <div className="text-[28px] font-extrabold my-1.5 text-text">
                                {formatDurationZh(report.totalPlayedMs)}
                            </div>
                            <div className="text-[12px] text-text-secondary whitespace-normal leading-[1.6]">
                                有效播放 {report.effectivePlays} 次 · 听过 {report.uniqueSongs} 首歌 ·{' '}
                                {report.uniqueArtists} 位歌手
                            </div>
                            <div className="text-[12px] text-text-secondary whitespace-normal leading-[1.6]">
                                活跃 {report.activeDays} 天 · 最长连续 {report.longestStreakDays} 天
                                {report.peakHour !== null
                                    ? ` · 高峰 ${String(report.peakHour).padStart(2, '0')}:00`
                                    : ''}
                            </div>
                            {report.peakDay ? (
                                <div className="text-[12px] text-text-muted mt-1">
                                    听歌最多的一天：{report.peakDay.localDate}（
                                    {formatDurationZh(report.peakDay.playedMs)}）
                                </div>
                            ) : null}
                            {report.personaTags.length > 0 ? (
                                <div className="flex flex-wrap gap-2 mt-2">
                                    {report.personaTags.map((tag) => (
                                        <span
                                            key={tag}
                                            className="px-[10px] py-1 rounded-[var(--radius-sm)] bg-accent-soft text-accent text-[12px] font-semibold"
                                        >
                                            #{tag}
                                        </span>
                                    ))}
                                </div>
                            ) : null}
                        </div>

                        {playableTopSongs.length > 0 ? (
                            <button
                                type="button"
                                className="border-0 bg-accent text-white rounded-[var(--radius-sm)] px-[14px] py-2 text-[13px] font-semibold cursor-pointer transition-opacity duration-150 hover:opacity-90"
                                disabled={saving}
                                onClick={() => void handleSaveTopPlaylist()}
                            >
                                {saving
                                    ? '正在生成歌单...'
                                    : `把本${periodType === 'month' ? '月' : '年'} Top ${playableTopSongs.length} 存为歌单`}
                            </button>
                        ) : null}

                        {report.topSongs.length > 0 ? (
                            <div className={CARD}>
                                <div className="text-[15px] font-bold text-text mb-1">
                                    最爱歌曲 Top {Math.min(5, report.topSongs.length)}
                                </div>
                                {report.topSongs.slice(0, 5).map((item, idx) => (
                                    <div
                                        key={item.musicId}
                                        className={RANK_ROW}
                                        onClick={() => {
                                            if (!item.music) return
                                            const pos = playableTopSongs.findIndex((m) => m.id === item.music?.id)
                                            if (pos >= 0) {
                                                setPlaying({ list: playableTopSongs, curIndex: pos })
                                                if (!isWideScreen) navi(ROUTES.PLAYING)
                                            }
                                        }}
                                    >
                                        <span
                                            className={cls(
                                                'w-[22px] text-center text-[13px] shrink-0',
                                                idx < 3 ? 'text-accent font-bold' : 'font-semibold text-text-muted'
                                            )}
                                        >
                                            {idx + 1}
                                        </span>
                                        {item.music?.albumId ? (
                                            <img
                                                src={`/file/album_cover/${encodeURIComponent(item.music.albumId)}`}
                                                alt={item.music.title}
                                                className={RANK_COVER}
                                            />
                                        ) : (
                                            <div className={RANK_COVER} />
                                        )}
                                        <div className="flex-1 min-w-0">
                                            <div className={RANK_TITLE}>{item.music?.title || '未知歌曲'}</div>
                                            <div className={RANK_SUB}>
                                                {item.music?.artist || '未知歌手'} · {formatDurationZh(item.playedMs)}
                                            </div>
                                        </div>
                                        <span className={RANK_COUNT}>{item.playCount} 次</span>
                                    </div>
                                ))}
                            </div>
                        ) : null}

                        {report.topArtists.length > 0 ? (
                            <div className={CARD}>
                                <div className="text-[15px] font-bold text-text mb-1">最爱歌手</div>
                                {report.topArtists.map((item, idx) => (
                                    <div key={item.artist} className={cls(RANK_ROW, 'cursor-default')}>
                                        <span
                                            className={cls(
                                                'w-[22px] text-center text-[13px] shrink-0',
                                                idx < 3 ? 'text-accent font-bold' : 'font-semibold text-text-muted'
                                            )}
                                        >
                                            {idx + 1}
                                        </span>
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
                                ))}
                            </div>
                        ) : null}

                        {report.topAlbums.length > 0 ? (
                            <div className={CARD}>
                                <div className="text-[15px] font-bold text-text mb-1">常听专辑</div>
                                {report.topAlbums.slice(0, 3).map((item, idx) => (
                                    <div
                                        key={item.albumId || item.album}
                                        className={RANK_ROW}
                                        onClick={() => {
                                            if (item.albumId) {
                                                navi(ROUTES.ALBUM_DETAIL.replace(':albumId', item.albumId))
                                            }
                                        }}
                                    >
                                        <span
                                            className={cls(
                                                'w-[22px] text-center text-[13px] shrink-0',
                                                idx < 3 ? 'text-accent font-bold' : 'font-semibold text-text-muted'
                                            )}
                                        >
                                            {idx + 1}
                                        </span>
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
                                ))}
                            </div>
                        ) : null}
                    </>
                )}
            </div>
        </div>
    )
}

export default StatsReport
