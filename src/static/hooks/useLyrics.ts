import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { findActiveLyricIndex } from '../../shareCommon/lrcParser'
import { LyricLine, LyricResponse } from '../../types/Lyric'
import { getLyric } from '../API'

const MAX_CACHE_ENTRIES = 50
const lyricCache = new Map<string, LyricResponse>()

const setCachedLyric = (musicId: string, data: LyricResponse) => {
    if (lyricCache.has(musicId)) {
        lyricCache.delete(musicId)
    }
    lyricCache.set(musicId, data)
    while (lyricCache.size > MAX_CACHE_ENTRIES) {
        const oldestKey = lyricCache.keys().next().value
        if (oldestKey === undefined) break
        lyricCache.delete(oldestKey)
    }
}

const isAbortError = (err: any): boolean => {
    return Boolean(
        axios.isCancel?.(err) ||
        err?.code === 'ERR_CANCELED' ||
        err?.name === 'AbortError' ||
        err?.name === 'CanceledError',
    )
}

export interface UseLyricsResult {
    lyric: LyricResponse | null;
    loading: boolean;
    error: string | null;
    activeIndex: number;
    activeLine: LyricLine | null;
    refresh: () => void;
}

export const useLyrics = (
    musicId: string | undefined,
    currentTime: number,
): UseLyricsResult => {
    const [lyric, setLyric] = useState<LyricResponse | null>(null)
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const abortRef = useRef<AbortController | null>(null)
    const activeMusicIdRef = useRef<string | undefined>(musicId)

    useEffect(() => {
        activeMusicIdRef.current = musicId
    }, [musicId])

    const loadLyric = useCallback((targetId: string, isRefresh: boolean) => {
        abortRef.current?.abort()
        const controller = new AbortController()
        abortRef.current = controller

        setLoading(true)
        setError(null)
        if (!isRefresh) {
            setLyric(null)
        }

        getLyric(targetId, { refresh: isRefresh, signal: controller.signal })
            .then(({ data }) => {
                if (controller.signal.aborted || activeMusicIdRef.current !== targetId) {
                    return
                }
                setCachedLyric(targetId, data)
                setLyric(data)
                setLoading(false)
            })
            .catch(err => {
                if (isAbortError(err) || controller.signal.aborted || activeMusicIdRef.current !== targetId) {
                    return
                }
                setError('歌词加载失败')
                setLoading(false)
            })
    }, [])

    useEffect(() => {
        abortRef.current?.abort()
        abortRef.current = null

        if (!musicId) {
            setLyric(null)
            setLoading(false)
            setError(null)
            return
        }

        const cached = lyricCache.get(musicId)
        if (cached) {
            // refresh LRU order
            setCachedLyric(musicId, cached)
            setLyric(cached)
            setLoading(false)
            setError(null)
            return
        }

        loadLyric(musicId, false)

        return () => {
            abortRef.current?.abort()
        }
    }, [musicId, loadLyric])

    const refresh = useCallback(() => {
        const targetId = activeMusicIdRef.current
        if (!targetId) return
        loadLyric(targetId, true)
    }, [loadLyric])

    const activeIndex = useMemo(() => {
        if (!lyric?.synced || !lyric.lines.length) {
            return -1
        }
        return findActiveLyricIndex(lyric.lines, currentTime)
    }, [lyric, currentTime])

    const activeLine = useMemo(() => {
        if (activeIndex < 0 || !lyric?.lines[activeIndex]) {
            return null
        }
        return lyric.lines[activeIndex]
    }, [lyric, activeIndex])

    return {
        lyric,
        loading,
        error,
        activeIndex,
        activeLine,
        refresh,
    }
}
