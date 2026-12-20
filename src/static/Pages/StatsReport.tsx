import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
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
import * as style from './styles/Analytics.module.less'

const { useEffect, useState, useMemo } = React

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
        <div className={style.pageWrap}>
            <Navibar title="听歌报告" />
            <div className={style.pageInner}>
                <div className={style.pillRow}>
                    <button
                        type="button"
                        style={{ flex: 1 }}
                        className={`${style.pill} ${periodType === 'month' ? style.pillActive : ''}`}
                        onClick={() => setPeriodType('month')}
                    >
                        月度报告
                    </button>
                    <button
                        type="button"
                        style={{ flex: 1 }}
                        className={`${style.pill} ${periodType === 'year' ? style.pillActive : ''}`}
                        onClick={() => setPeriodType('year')}
                    >
                        年度报告
                    </button>
                </div>

                <div className={style.pillRow}>
                    {periodOptions.map((key) => (
                        <button
                            key={key}
                            type="button"
                            className={`${style.pill} ${selectedPeriod === key ? style.pillActive : ''}`}
                            onClick={() => setSelectedPeriod(key)}
                        >
                            {key}
                        </button>
                    ))}
                </div>

                {loading ? (
                    <div className={style.emptyText}>加载报告...</div>
                ) : !report || report.effectivePlays === 0 ? (
                    <div className={style.emptyText}>{selectedPeriod} 暂无足够听歌记录</div>
                ) : (
                    <>
                        <div className={style.card}>
                            <div style={{ fontSize: 13, fontWeight: 600, color: '#4b6bfb' }}>
                                {periodType === 'month'
                                    ? `${report.periodKey} 月度听歌报告`
                                    : `${report.periodKey} 年度听歌报告`}
                            </div>
                            <div style={{ fontSize: 28, fontWeight: 800, margin: '6px 0' }}>
                                {formatDurationZh(report.totalPlayedMs)}
                            </div>
                            <div className={style.rankSub} style={{ whiteSpace: 'normal', lineHeight: 1.6 }}>
                                有效播放 {report.effectivePlays} 次 · 听过 {report.uniqueSongs} 首歌 ·{' '}
                                {report.uniqueArtists} 位歌手
                            </div>
                            <div className={style.rankSub} style={{ whiteSpace: 'normal', lineHeight: 1.6 }}>
                                活跃 {report.activeDays} 天 · 最长连续 {report.longestStreakDays} 天
                                {report.peakHour !== null
                                    ? ` · 高峰 ${String(report.peakHour).padStart(2, '0')}:00`
                                    : ''}
                            </div>
                            {report.peakDay ? (
                                <div className={style.sectionHint} style={{ marginTop: 4 }}>
                                    听歌最多的一天：{report.peakDay.localDate}（
                                    {formatDurationZh(report.peakDay.playedMs)}）
                                </div>
                            ) : null}
                            {report.personaTags.length > 0 ? (
                                <div className={style.tagsRow}>
                                    {report.personaTags.map((tag) => (
                                        <span key={tag} className={style.personaTag}>
                                            #{tag}
                                        </span>
                                    ))}
                                </div>
                            ) : null}
                        </div>

                        {playableTopSongs.length > 0 ? (
                            <button
                                type="button"
                                className={style.primaryBtn}
                                disabled={saving}
                                onClick={() => void handleSaveTopPlaylist()}
                            >
                                {saving
                                    ? '正在生成歌单...'
                                    : `把本${periodType === 'month' ? '月' : '年'} Top ${playableTopSongs.length} 存为歌单`}
                            </button>
                        ) : null}

                        {report.topSongs.length > 0 ? (
                            <div className={style.card}>
                                <div className={style.sectionTitle} style={{ fontSize: 15, marginBottom: 4 }}>
                                    最爱歌曲 Top {Math.min(5, report.topSongs.length)}
                                </div>
                                {report.topSongs.slice(0, 5).map((item, idx) => (
                                    <div
                                        key={item.musicId}
                                        className={style.rankRow}
                                        onClick={() => {
                                            if (!item.music) return
                                            const pos = playableTopSongs.findIndex((m) => m.id === item.music?.id)
                                            if (pos >= 0) {
                                                setPlaying({ list: playableTopSongs, curIndex: pos })
                                                if (!isWideScreen) navi(ROUTES.PLAYING)
                                            }
                                        }}
                                    >
                                        <span className={`${style.rankNum} ${idx < 3 ? style.rankTop : ''}`}>
                                            {idx + 1}
                                        </span>
                                        {item.music?.albumId ? (
                                            <img
                                                src={`/file/album_cover/${encodeURIComponent(item.music.albumId)}`}
                                                alt={item.music.title}
                                                className={style.rankCover}
                                            />
                                        ) : (
                                            <div className={style.rankCover} />
                                        )}
                                        <div className={style.rankInfo}>
                                            <div className={style.rankTitle}>
                                                {item.music?.title || '未知歌曲'}
                                            </div>
                                            <div className={style.rankSub}>
                                                {item.music?.artist || '未知歌手'} ·{' '}
                                                {formatDurationZh(item.playedMs)}
                                            </div>
                                        </div>
                                        <span className={style.rankCount}>{item.playCount} 次</span>
                                    </div>
                                ))}
                            </div>
                        ) : null}

                        {report.topArtists.length > 0 ? (
                            <div className={style.card}>
                                <div className={style.sectionTitle} style={{ fontSize: 15, marginBottom: 4 }}>
                                    最爱歌手
                                </div>
                                {report.topArtists.map((item, idx) => (
                                    <div key={item.artist} className={style.rankRow} style={{ cursor: 'default' }}>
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
                                ))}
                            </div>
                        ) : null}

                        {report.topAlbums.length > 0 ? (
                            <div className={style.card}>
                                <div className={style.sectionTitle} style={{ fontSize: 15, marginBottom: 4 }}>
                                    常听专辑
                                </div>
                                {report.topAlbums.slice(0, 3).map((item, idx) => (
                                    <div
                                        key={item.albumId || item.album}
                                        className={style.rankRow}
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
