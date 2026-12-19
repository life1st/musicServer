import * as React from 'react'
import cls from 'classnames'
import { LyricResponse } from '../../../types/Lyric'
import * as style from './LyricView.module.less'

const { useCallback, useEffect, useRef } = React

const MANUAL_SCROLL_PAUSE_MS = 3000

export interface LyricViewProps {
    lyric: LyricResponse | null;
    loading: boolean;
    error: string | null;
    activeIndex: number;
    hasMusic: boolean;
    onSeek: (time: number) => void;
    onRefresh: () => void;
}

const LyricView = (props: LyricViewProps) => {
    const {
        lyric,
        loading,
        error,
        activeIndex,
        hasMusic,
        onSeek,
        onRefresh,
    } = props

    const scrollerRef = useRef<HTMLDivElement>(null)
    const lineRefs = useRef<Array<HTMLDivElement | null>>([])
    const userScrollingRef = useRef(false)
    const scrollTimerRef = useRef<number | null>(null)
    const hasInitialScrollRef = useRef(false)

    const clearPauseTimer = useCallback(() => {
        if (scrollTimerRef.current !== null) {
            window.clearTimeout(scrollTimerRef.current)
            scrollTimerRef.current = null
        }
    }, [])

    const handleUserScrollIntent = useCallback(() => {
        userScrollingRef.current = true
        clearPauseTimer()
        scrollTimerRef.current = window.setTimeout(() => {
            userScrollingRef.current = false
            scrollTimerRef.current = null
        }, MANUAL_SCROLL_PAUSE_MS)
    }, [clearPauseTimer])

    useEffect(() => {
        return () => {
            clearPauseTimer()
        }
    }, [clearPauseTimer])

    useEffect(() => {
        hasInitialScrollRef.current = false
        userScrollingRef.current = false
        clearPauseTimer()
        if (scrollerRef.current) {
            scrollerRef.current.scrollTop = 0
        }
    }, [lyric?.musicId, lyric?.raw, clearPauseTimer])

    useEffect(() => {
        if (!lyric?.synced || activeIndex < 0 || userScrollingRef.current) {
            return
        }
        const container = scrollerRef.current
        const activeEl = lineRefs.current[activeIndex]
        if (!container || !activeEl) {
            return
        }

        const targetTop = Math.max(
            0,
            activeEl.offsetTop - container.clientHeight / 2 + activeEl.offsetHeight / 2,
        )
        const behavior: ScrollBehavior = hasInitialScrollRef.current ? 'smooth' : 'auto'
        hasInitialScrollRef.current = true
        container.scrollTo({ top: targetTop, behavior })
    }, [lyric, activeIndex])

    const handleLineClick = useCallback((time: number) => {
        userScrollingRef.current = false
        clearPauseTimer()
        onSeek(time)
    }, [clearPauseTimer, onSeek])

    lineRefs.current.length = lyric?.synced ? lyric.lines.length : 0

    if (!hasMusic) {
        return (
            <div className={style.container}>
                <div className={style.statusBox}>
                    <p>暂无播放歌曲</p>
                </div>
            </div>
        )
    }

    if (loading) {
        return (
            <div className={style.container}>
                <div className={style.statusBox}>
                    <p>歌词加载中...</p>
                </div>
            </div>
        )
    }

    if (error) {
        return (
            <div className={style.container}>
                <div className={style.statusBox}>
                    <p>{error}</p>
                    <button type="button" className={style.actionBtn} onClick={onRefresh}>
                        重试
                    </button>
                </div>
            </div>
        )
    }

    if (!lyric || !lyric.hasLyrics) {
        return (
            <div className={style.container}>
                <div className={style.statusBox}>
                    <p>暂无歌词</p>
                    <button type="button" className={style.actionBtn} onClick={onRefresh}>
                        重新获取
                    </button>
                </div>
            </div>
        )
    }

    if (lyric.synced && lyric.lines.length > 0) {
        return (
            <div className={style.container}>
                <div
                    className={style.scroller}
                    ref={scrollerRef}
                    onWheel={handleUserScrollIntent}
                    onTouchStart={handleUserScrollIntent}
                    data-lyric-mode="synced"
                >
                    <div className={style.spacer} />
                    {lyric.lines.map((line, index) => {
                        const isActive = index === activeIndex
                        return (
                            <div
                                key={`${line.time}-${index}`}
                                ref={el => { lineRefs.current[index] = el }}
                                className={cls(style.line, isActive && style.lineActive)}
                                data-lyric-index={index}
                                data-active={isActive ? 'true' : 'false'}
                                data-time={line.time}
                                onClick={() => handleLineClick(line.time)}
                            >
                                <p className={style.lineText}>{line.text}</p>
                                {line.subLines?.map((sub, subIdx) => (
                                    <p key={subIdx} className={style.subLine}>{sub}</p>
                                ))}
                            </div>
                        )
                    })}
                    <div className={style.spacer} />
                </div>
            </div>
        )
    }

    return (
        <div className={style.container}>
            <p className={style.plainHint}>纯文本歌词，暂不支持同步滚动</p>
            <div className={style.scroller} ref={scrollerRef} data-lyric-mode="plain">
                <div className={style.plainSpacer} />
                {lyric.plainLines.map((line, index) => (
                    line === '' ? (
                        <div key={index} className={style.plainBlank} />
                    ) : (
                        <p key={index} className={style.plainLine}>{line}</p>
                    )
                ))}
                <div className={style.plainSpacer} />
            </div>
        </div>
    )
}

export default LyricView
