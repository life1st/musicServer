import * as React from 'react'
import cls from 'classnames'
import { LyricResponse } from '../../../types/Lyric'

const { useCallback, useEffect, useRef } = React

const MANUAL_SCROLL_PAUSE_MS = 3000

const containerCls = 'relative flex-1 min-h-0 w-full flex flex-col overflow-hidden'
const statusBoxCls = 'flex-1 flex flex-col items-center justify-center p-6 text-center text-text-muted text-sm gap-3'
const actionBtnCls =
    'border border-border bg-surface-elevated text-text rounded-[var(--radius-pill)] py-[7px] px-[18px] text-[13px] font-medium cursor-pointer transition-colors duration-150 ease-[ease] hover:bg-accent-soft hover:border-accent hover:text-accent'
const scrollerCls =
    'relative flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-6 box-border [-webkit-overflow-scrolling:touch] [mask-image:linear-gradient(to_bottom,transparent_0%,#000_10%,#000_90%,transparent_100%)] [-webkit-mask-image:linear-gradient(to_bottom,transparent_0%,#000_10%,#000_90%,transparent_100%)]'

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
            <div className={containerCls}>
                <div className={statusBoxCls}>
                    <p>暂无播放歌曲</p>
                </div>
            </div>
        )
    }

    if (loading) {
        return (
            <div className={containerCls}>
                <div className={statusBoxCls}>
                    <p>歌词加载中...</p>
                </div>
            </div>
        )
    }

    if (error) {
        return (
            <div className={containerCls}>
                <div className={statusBoxCls}>
                    <p>{error}</p>
                    <button type="button" className={actionBtnCls} onClick={onRefresh}>
                        重试
                    </button>
                </div>
            </div>
        )
    }

    if (!lyric || !lyric.hasLyrics) {
        return (
            <div className={containerCls}>
                <div className={statusBoxCls}>
                    <p>暂无歌词</p>
                    <button type="button" className={actionBtnCls} onClick={onRefresh}>
                        重新获取
                    </button>
                </div>
            </div>
        )
    }

    if (lyric.synced && lyric.lines.length > 0) {
        return (
            <div className={containerCls}>
                <div
                    className={scrollerCls}
                    ref={scrollerRef}
                    onWheel={handleUserScrollIntent}
                    onTouchStart={handleUserScrollIntent}
                    data-lyric-mode="synced"
                >
                    <div className="h-[40%] shrink-0" />
                    {lyric.lines.map((line, index) => {
                        const isActive = index === activeIndex
                        return (
                            <div
                                key={`${line.time}-${index}`}
                                ref={el => { lineRefs.current[index] = el }}
                                className={cls(
                                    'py-2.5 px-3 text-center cursor-pointer rounded-[var(--radius-sm)] transition-[color,transform,background-color] duration-200 ease-[ease] leading-[1.55] break-words hover:bg-surface-elevated',
                                    isActive
                                        ? 'text-accent text-[17px] font-semibold scale-[1.02] hover:text-accent'
                                        : 'text-text-muted text-sm hover:text-text-secondary'
                                )}
                                data-lyric-index={index}
                                data-active={isActive ? 'true' : 'false'}
                                data-time={line.time}
                                onClick={() => handleLineClick(line.time)}
                            >
                                <p className="m-0">{line.text}</p>
                                {line.subLines?.map((sub, subIdx) => (
                                    <p
                                        key={subIdx}
                                        className={cls(
                                            'mt-1 mx-0 mb-0 font-normal leading-[1.4]',
                                            isActive ? 'text-text-secondary text-[13px]' : 'text-text-muted text-xs'
                                        )}
                                    >
                                        {sub}
                                    </p>
                                ))}
                            </div>
                        )
                    })}
                    <div className="h-[40%] shrink-0" />
                </div>
            </div>
        )
    }

    return (
        <div className={containerCls}>
            <p className="text-xs text-text-muted text-center pt-1.5 px-4 pb-0.5 shrink-0">
                纯文本歌词，暂不支持同步滚动
            </p>
            <div className={scrollerCls} ref={scrollerRef} data-lyric-mode="plain">
                <div className="h-6" />
                {lyric.plainLines.map((line, index) => (
                    line === '' ? (
                        <div key={index} className="h-3" />
                    ) : (
                        <p key={index} className="py-[7px] px-3 text-center text-text-secondary text-sm leading-[1.65] break-words">{line}</p>
                    )
                ))}
                <div className="h-6" />
            </div>
        </div>
    )
}

export default LyricView
