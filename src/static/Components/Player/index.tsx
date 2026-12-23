import * as React from 'react'
import * as style from './Player.module.less'
import { useMatch, useNavigate, useSearchParams } from 'react-router-dom'
import cls from 'classnames'
import { useMemoizedFn } from 'ahooks'
import { useAtomValue, useSetAtom, useAtom } from 'jotai'
import { ROUTES } from '../../consts'
import { infinitePlayAtom, musicState, playingState } from '../../model/playing'
import { getRadioNext } from '../../API/analyticsApi'
import { globalData } from '../../model/global'
import { dynamicCoverAccentAtom, losslessTranscodeAtom } from '../../model/settings'
import { PLAY_CONTROL } from '../../consts'
import { RESP_STATE } from '../../../shareCommon/consts'
import { Music } from '../../../types/Music'
import { deleteMusic } from '../../API'
import { useProgress } from '../../hooks/useProgress'
import { useShortcuts } from '../../hooks/useShortcuts'
import { useLyrics } from '../../hooks/useLyrics'
import { Svg } from '../Svg'
import Cover from '../Cover'
import PlayerInfo from './PlayerInfo'
import LyricView from './LyricView'
import { AudioWave, IAudioWave } from '../AudioWave'
import { Playmode, PLAY_MODE } from './Playmode'
import { getMusicMeta } from '../../API'
import { getImgThemeColors } from '../../utils/color'
import {
    applyDynamicCoverAccent,
    extractCoverDominantRgb,
    type RGB,
} from '../../utils/coverColor'
import { webPlayTracker } from '../../utils/playTracker'

const { Fragment, memo, useRef, useEffect, useState, useMemo, useCallback } = React
const MemoCover = memo(Cover)
const MemoAudioWave = memo(AudioWave)
const MemoPlaymode = memo(Playmode)
const MemoLyricView = memo(LyricView)
const { origin } = window.location

const icNext = require('../../imgs/ic-next.svg')
const icPause = require('../../imgs/ic-pause.svg')
const icPlay = require('../../imgs/ic-play.svg')
const icAudioHigh = require('../../imgs/ic-audio-high.svg')
const icCheckList = require('../../imgs/ic-checklist.svg')
const icLyric = require('../../imgs/ic-lyric-music.svg')

interface IPlayer {
    onPlayEnd?: (PLAY_CONTROL) => () => void;
    onPlayError?: (m: Music) => void;
    onPrevSong?: () => void;
    onNextSong?: () => void;
}

const ProgressBar = memo(({ progressPercent, progressRef }: {
    progressPercent: number;
    progressRef: React.RefObject<HTMLDivElement>;
}) => (
    <div className={style.progressContainer} ref={progressRef}>
        <div className={style.progress} style={{ width: `${progressPercent}%` }} />
        <div className={style.progressDot} style={{ left: `${progressPercent}%` }} />
    </div>
))

const TimeBar = memo(({ hasMusic, current, duration }: {
    hasMusic: boolean;
    current: string;
    duration: string;
}) => (
    <div className={style.timeContainer}>
        {hasMusic ? (
            <Fragment>
                <p>{current}</p>
                <p>{duration}</p>
            </Fragment>
        ) : null}
    </div>
))

const MiniProgressBar = memo(({ progressPercent }: { progressPercent: number }) => (
    <div className={style.progressContainer}>
        <div className={style.progress} style={{ width: `${progressPercent}%` }} />
    </div>
))

const Player = (props: IPlayer) => {
    const [ searchParams, setSearchParams ] = useSearchParams()
    const matchPlayingRoute = useMatch(ROUTES.PLAYING)
    const naviTo = useNavigate()

    const { music } = useAtomValue(musicState)
    const { curIndex, list } = useAtomValue(playingState)
    const [ { themeColors, isWideScreen }, setGlobalData ] = useAtom(globalData)
    const dynamicCoverAccent = useAtomValue(dynamicCoverAccentAtom)
    const losslessTranscode = useAtomValue(losslessTranscodeAtom)
    const setPlaying = useSetAtom(playingState)
    const [ isPlaying, setIsPlaying ] = useState(false)
    const [ time, setTime ] = useState(0)
    const [ volume, setVolume ] = useState(1)
    const [progressPercent, setProgressPercent] = useState(0)
    const [showLyric, setShowLyric] = useState(false)
    const curDuration = useRef(0)
    const {
        lyric,
        loading: lyricLoading,
        error: lyricError,
        activeIndex: activeLyricIndex,
        activeLine: activeLyricLine,
        refresh: refreshLyric,
    } = useLyrics(music?.id, time)
    const waveFillColor = useMemo(() => {
        const color = themeColors?.[0]
        if (color && color.length >= 3) {
            const [r, g, b] = color
            return `rgba(${r}, ${g}, ${b}, 0.2)`
        }
        return null
    }, [themeColors])
    const matchPlaying = matchPlayingRoute || isWideScreen
    
    const naviToFullplayer = useMemoizedFn(() => {
        if (music) {
            naviTo(ROUTES.PLAYING)
        }
    })
    const naviBack = useMemoizedFn(() => naviTo(-1))
    const naviToList = useMemoizedFn(() => { naviTo(ROUTES.PLAYING_LIST) })

    const waveRef = useRef<IAudioWave>(null)
    const handleSwitchPlaying = (type: PLAY_CONTROL) => () => {
        if (list.length === 0) return
        let nextIndex = -1
        if (playMode === PLAY_MODE.random) {
            if (list.length === 1) {
                nextIndex = 0
            } else {
                do {
                    nextIndex = Math.floor(Math.random() * list.length)
                } while (nextIndex === curIndex)
            }
        } else if (curIndex !== null) {
            if (type === PLAY_CONTROL.prev) {
                nextIndex = Math.max(0, curIndex - 1)
            }
            if (type === PLAY_CONTROL.next) {
                nextIndex = curIndex + 1 < list.length ? curIndex + 1 : 0
            }
        } else {
            nextIndex = 0
        }
        if (nextIndex >= 0 && nextIndex < list.length) {
            setPlaying(prev => ({
                ...prev,
                curIndex: nextIndex,
            }))
        }
    }
    const handlePlayPrev = useMemoizedFn(handleSwitchPlaying(PLAY_CONTROL.prev))
    const handlePlayNext = useMemoizedFn(handleSwitchPlaying(PLAY_CONTROL.next))
    const handlePlayEnd = useMemoizedFn(() => {
        webPlayTracker.finish('completed')
        if (playMode === PLAY_MODE.singleLoop && audioRef.current) {
            if (music) {
                webPlayTracker.startTrack(music, (curDuration.current || 0) * 1000)
            }
            audioRef.current.currentTime = 0
            setTimeout(handlePlay, 0);
        } else {
            handlePlayNext()
        }
    })
    const handlePlayError = useMemoizedFn(async () => {
        if (!music) return
        webPlayTracker.finish('error')
        const isSure = confirm(`play ${music.title + '-' + music.artist} error, delete it?`)
        if (isSure) {
            const {status, data} = await deleteMusic(music.id)
            if (status === 200) {
                if (data.status === RESP_STATE.success) {
                    console.log('delete success')
                }
                if (data.status === RESP_STATE.alreadyDone) {
                    console.log('already deleted')
                }
            }
        }
        handlePlayNext()
    })
    const checkHasMusic = (afterFunc) => {
        if (music) {
            afterFunc()
        }
    }
    const handlePause = useMemoizedFn(() => {
        checkHasMusic(() => {
            audioRef.current?.pause()
            setTimeout(() => {
                if (audioRef.current?.paused) {
                    waveRef.current?.stop()
                }
            }, 300);
        }) 
    })
    const handlePlay = useMemoizedFn(() => {
        checkHasMusic(async () => {
            try {
                await audioRef.current?.play()
                waveRef.current?.start()
            } catch (e) {
                console.log('play failed', e)
            }
        })
    })

    const [ playMode, setPlayMode ] = useState<PLAY_MODE>(PLAY_MODE.inOrder)
    const infinitePlay = useAtomValue(infinitePlayAtom)
    const isFetchingRadioRef = useRef(false)
    const radioBackoffUntilRef = useRef(0)

    useEffect(() => {
        if (!infinitePlay || playMode === PLAY_MODE.singleLoop) return
        if (curIndex === null || list.length === 0) return
        const remaining = list.length - 1 - curIndex
        if (remaining > 2) return
        if (isFetchingRadioRef.current) return
        if (Date.now() < radioBackoffUntilRef.current) return

        const currentTrack = list[curIndex]
        if (!currentTrack) return

        const seedMusicIds = [currentTrack.id]
        const recentStart = Math.max(0, curIndex - 4)
        const recentPlayedIds = list.slice(recentStart, curIndex + 1).map((m) => m.id)
        const excludeIds = list.map((m) => m.id)

        isFetchingRadioRef.current = true
        getRadioNext({
            seedMusicIds,
            recentPlayedIds,
            excludeIds,
            limit: 5,
            explorationRate: 0.2,
        })
            .then(({ songs }) => {
                if (songs.length === 0) {
                    radioBackoffUntilRef.current = Date.now() + 30_000
                    return
                }
                setPlaying((prev) => {
                    const existingIds = new Set(prev.list.map((m) => m.id))
                    const additions = songs.filter((m) => !existingIds.has(m.id))
                    if (additions.length === 0) return prev
                    let nextList = [...prev.list, ...additions]
                    let nextIndex = prev.curIndex
                    const maxLength = 100
                    const keepHistory = 20
                    if (nextList.length > maxLength && nextIndex !== null) {
                        const trimBefore = Math.max(0, nextIndex - keepHistory)
                        const maxTrim = Math.min(trimBefore, nextList.length - maxLength)
                        if (maxTrim > 0) {
                            nextList = nextList.slice(maxTrim)
                            nextIndex = nextIndex - maxTrim
                        }
                    }
                    return {
                        ...prev,
                        list: nextList,
                        curIndex: nextIndex,
                    }
                })
            })
            .catch(() => {
                radioBackoffUntilRef.current = Date.now() + 15_000
            })
            .finally(() => {
                isFetchingRadioRef.current = false
            })
    }, [infinitePlay, playMode, curIndex, list, setPlaying])

    useEffect(() => {
        if (matchPlayingRoute) {
            const musicId = searchParams.get('id')
            if (!music && !musicId) {
                naviTo(ROUTES.LIBRARY)
            }
            if (music && !musicId) {
                setSearchParams({ id: music.id }, { replace: true })
            }
            if (!music && musicId) {
                getMusicMeta(musicId).then(({status, data}) => {
                    if (status === 200) {
                        setPlaying({
                            list: [data.music],
                            curIndex: 0
                        })
                    }
                })
            }
        }
    }, [matchPlayingRoute])

    const audioRef = useRef<HTMLAudioElement>(null)
    useEffect(() => {
        const audio = audioRef.current
        setTime(0)
        setProgressPercent(0)
        curDuration.current = 0
        if (music && audio) {
            webPlayTracker.startTrack(music)
            if (audio.readyState > 0) {
                audio.currentTime = 0
            }
            setTimeout(handlePlay, 0)
        }
        audio?.addEventListener('ended', handlePlayEnd)
        return () => {
            audio?.removeEventListener('ended', handlePlayEnd)
        }
    }, [music, audioRef])

    const handlePlayTimeupdate = useMemoizedFn(() => {
        const { duration, currentTime } = audioRef.current || {}
        if (duration && Number.isFinite(duration) && duration > 0 && typeof currentTime === 'number') {
            curDuration.current = duration
            setTime(currentTime)
            if (!progressMoving.current) {
                setProgressPercent(Number((currentTime / duration * 100).toFixed(1)))
            }
        }
    })
    const handleLoadedMetadata = useMemoizedFn(() => {
        const { duration, currentTime } = audioRef.current || {}
        if (duration && Number.isFinite(duration) && duration > 0) {
            curDuration.current = duration
            webPlayTracker.updateDuration(duration * 1000)
            setTime(typeof currentTime === 'number' ? currentTime : 0)
        }
    })
    useEffect(() => {
        const audio = audioRef.current
        const handlePlayStatusChange = () => {
            const playing = !audio?.paused
            setIsPlaying(playing)
            if (playing) {
                webPlayTracker.onPlaying()
            } else {
                webPlayTracker.onPaused()
            }
        }
        const handlePageHide = () => {
            webPlayTracker.finish('stopped', { keepalive: true })
        }
        audio?.addEventListener('pause', handlePlayStatusChange)
        audio?.addEventListener('play', handlePlayStatusChange)
        audio?.addEventListener('timeupdate', handlePlayTimeupdate)
        audio?.addEventListener('loadedmetadata', handleLoadedMetadata)
        audio?.addEventListener('error', handlePlayError)
        window.addEventListener('pagehide', handlePageHide)

        return () => {
            audio?.removeEventListener('pause', handlePlayStatusChange)
            audio?.removeEventListener('play', handlePlayStatusChange)
            audio?.removeEventListener('timeupdate', handlePlayTimeupdate)
            audio?.removeEventListener('loadedmetadata', handleLoadedMetadata)
            audio?.removeEventListener('error', handlePlayError)
            window.removeEventListener('pagehide', handlePageHide)
        }
    }, [audioRef])

    const lastColorCoverRef = useRef<string>('')
    const lastAccentRgbRef = useRef<RGB | null>(null)

    useEffect(() => {
        applyDynamicCoverAccent(music ? lastAccentRgbRef.current : null, dynamicCoverAccent)
    }, [dynamicCoverAccent, music])

    const handleCoverUpdate = useCallback((imgNode: HTMLImageElement | null) => {
        if (!imgNode) return
        const coverSrc = imgNode.currentSrc || imgNode.src || ''
        if (coverSrc && coverSrc === lastColorCoverRef.current) {
            return
        }
        const dominantRgb = extractCoverDominantRgb(imgNode)
        const colors = getImgThemeColors(imgNode)
        lastColorCoverRef.current = coverSrc
        if (dominantRgb) {
            lastAccentRgbRef.current = dominantRgb
            applyDynamicCoverAccent(dominantRgb, dynamicCoverAccent)
        } else if (!coverSrc || coverSrc.includes('ic-album-default') || coverSrc.endsWith('.svg')) {
            lastAccentRgbRef.current = null
            applyDynamicCoverAccent(null, dynamicCoverAccent)
        }
        if (colors.length > 0) {
            setGlobalData(_state => ({
                ..._state,
                themeColors: colors,
            }))
        }
    }, [setGlobalData, dynamicCoverAccent])

    const fullProgressRef = useRef<HTMLDivElement>(null)
    const progressMoving = useRef<boolean>(false)
    const handleProgressSet = useCallback((progress: number) => {
        const clamped = Math.max(0, Math.min(100, progress))
        if (audioRef.current && curDuration.current > 0) {
            const nextTime = clamped / 100 * curDuration.current
            audioRef.current.currentTime = nextTime
            setTime(nextTime)
            setProgressPercent(clamped)
        }
    }, [])
    const handleSeekToTime = useMemoizedFn((targetTime: number) => {
        const audio = audioRef.current
        if (!audio) return
        const maxDuration = Number.isFinite(audio.duration) && audio.duration > 0
            ? audio.duration
            : curDuration.current
        const clampedTime = maxDuration > 0
            ? Math.max(0, Math.min(maxDuration, targetTime))
            : Math.max(0, targetTime)
        audio.currentTime = clampedTime
        setTime(clampedTime)
        if (maxDuration > 0) {
            curDuration.current = maxDuration
            setProgressPercent(Number((clampedTime / maxDuration * 100).toFixed(1)))
        }
    })
    const handleProgressMove = (p) => {
        if (p < 100 && p > 0) {
            setProgressPercent(p)
        }
    }
    useProgress({
        containerRef: fullProgressRef,
        onProgressSet: handleProgressSet,
        onMove: handleProgressMove,
        onPressStatusChange: (isPressing) => {
            progressMoving.current = isPressing
        }
    })

    const volumeRef = useRef<HTMLDivElement>(null)
    const handleVolumeSet = (progress: number) => {
        const clamped = Math.max(0, Math.min(100, progress))
        const percent = clamped / 100
        setVolume(percent)
        if (audioRef.current) {
            audioRef.current.volume = percent
        }
    }
    useProgress({ containerRef: volumeRef, onProgressSet: handleVolumeSet, onMove: handleVolumeSet })

    useShortcuts({
        'space': {
            handler: ({ctrl}) => {
                if (matchPlaying || ctrl) {
                    music ? isPlaying ? handlePause() : handlePlay() : null
                }
            }
        },
        'arrowdown': {
            handler: () => {
                const nextVolume = volume * 100 - 10
                if (matchPlaying && nextVolume >= 0) {
                    handleVolumeSet(nextVolume)
                }
            }
        },
        'arrowup': {
            handler: () => {
                const nextVolume = volume * 100 + 10
                if (matchPlaying && nextVolume <= 100) {
                    handleVolumeSet(nextVolume)
                }
            }
        },
    })

    const handleOpenLyric = useMemoizedFn(() => {
        setShowLyric(prev => !prev)
    })

    const info = useMemo(() => {
        if (!music) {
            return {
                title: 'No Playing',
                desc: '',
                src: '',
                cover: ''
            }
        }
        const { album, artist } = music
        let desc = artist
        if (album) {
            desc = `${artist} - ${album}`
        }
        return {
            title: `${music.title} - ${music.artist}`,
            desc,
            src: `${origin}/file/music/${music.id}${losslessTranscode ? '?transcode=1' : ''}`,
            cover: `${origin}/file/album_cover/${music.albumId}`,
        }
    }, [music, losslessTranscode])

    const displayTimes = useMemo(() => {
        const formatTime = (value: number) => {
            const safe = Number.isFinite(value) && value > 0 ? value : 0
            const minute = Math.floor(safe / 60)
            const second = Math.floor(safe % 60)
            return `${minute}:${second < 10 ? '0' + second : second}`
        }
        if (!music) {
            return {
                duration: '00:00',
                time: '00:00'
            }
        }
        return {
            duration: formatTime(curDuration.current),
            time: formatTime(time)
        }
    }, [time, curDuration.current, music])

    const fullPlayerRef = useRef<HTMLDivElement>(null)
    return (
        <Fragment>
            <audio controls src={info.src || undefined} ref={audioRef} className={style.audioRef} />
            <div className={cls(style.fullContainer, showLyric ? style.lyricMode : '', !matchPlaying ? style.hideFull : '')} ref={fullPlayerRef}>
                    <MemoAudioWave
                        ref={waveRef}
                        audioRef={audioRef}
                        className={style.AudioWave}
                        fillColor={waveFillColor}
                    />
                    { isWideScreen && !matchPlayingRoute ? null : <Svg src={require('../../imgs/arrow-down.svg')} className={style.icCloseFullPlayer} onClick={naviBack} /> }
                    { showLyric ? (
                        <Fragment>
                            <div className={style.lyricHeader}>
                                { music ? (
                                    <Fragment>
                                        <p className={style.lyricTitle} title={music.title}>{music.title}</p>
                                        <PlayerInfo {...music as Music} />
                                    </Fragment>
                                ) : <p className={style.lyricTitle}>{info.title}</p> }
                            </div>
                            <div className={style.lyricStage}>
                                <MemoLyricView
                                    lyric={lyric}
                                    loading={lyricLoading}
                                    error={lyricError}
                                    activeIndex={activeLyricIndex}
                                    hasMusic={Boolean(music)}
                                    onSeek={handleSeekToTime}
                                    onRefresh={refreshLyric}
                                />
                            </div>
                        </Fragment>
                    ) : (
                        <Fragment>
                            <div className={style.coverContainer}>
                                <MemoCover
                                    onUpdate={handleCoverUpdate}
                                    src={info.cover} 
                                    className={cls(style.fullCover, music ? style.playing : '')} 
                                />
                                {music ? <MemoCover src={info.cover} className={style.fullCoverBlur} /> : null}
                            </div>
                            <div className={style.fullContent}>
                                { music ? (
                                    <Fragment>
                                        <p className={style.fullTitle} title={music.title}>{music.title}</p>
                                        <PlayerInfo {...music as Music} />
                                        { activeLyricLine?.text ? (
                                            <p
                                                className={style.inlineLyricPreview}
                                                title={activeLyricLine.text}
                                                onClick={handleOpenLyric}
                                            >
                                                {activeLyricLine.text}
                                            </p>
                                        ) : null }
                                    </Fragment>
                                ) : <p>{info.title}</p> }
                            </div>
                        </Fragment>
                    ) }
                    <ProgressBar progressPercent={progressPercent} progressRef={fullProgressRef} />
                    <TimeBar hasMusic={Boolean(music)} current={displayTimes.time} duration={displayTimes.duration} />
                    <div className={style.controlBtns}>
                        <Svg src={icNext} className={style.btnPrev} onClick={handlePlayPrev} />
                        {
                            isPlaying ? (
                                <Svg src={icPause} className={style.btnPause} onClick={handlePause} />
                            ) : (
                                <Svg src={icPlay} className={style.btnPlay} onClick={handlePlay} />
                            )
                        }
                        <Svg src={icNext} className={style.btnNext} onClick={handlePlayNext} />
                    </div>
                    <div className={style.endingContainer}>
                        <Svg src={icAudioHigh} className={style.icVolume} />
                        <div 
                            className={style.volumeContainer}
                            ref={volumeRef}
                        >
                            <div className={style.volumeProgress} style={{width: `${volume * 100}%`}} />
                            <div className={style.volumeDot} style={{left: `${volume * 100}%`}} />
                        </div>
                        <Svg src={icCheckList} className={cls(style.icPlayinglist, style.rbside)} onClick={naviToList} />
                        <MemoPlaymode mode={playMode} onChange={setPlayMode} className={style.rbside} />
                        <Svg src={icLyric} className={cls(style.icLyric, style.rbside, showLyric && style.icLyricActive)} onClick={handleOpenLyric} />
                    </div>
                </div>
            { matchPlaying ? null : (
                <div className={style.miniContainer}>
                    <MiniProgressBar progressPercent={progressPercent} />
                    <MemoCover 
                        src={info.cover} 
                        className={style.cover} 
                        onClick={naviToFullplayer} 
                        onUpdate={handleCoverUpdate}
                    />
                    <div className={style.infoText} title={info.title} onClick={naviToFullplayer}>
                        <p className={style.miniTitle}>{music ? music.title : '未在播放'}</p>
                        <p className={style.miniArtist}>{music ? (music.artist || '未知歌手') : '选择一首歌曲开始聆听'}</p>
                    </div>
                    <div className={style.oprations}>
                        <Svg
                            onClick={isPlaying ? handlePause : handlePlay}
                            src={isPlaying ? icPause : icPlay } 
                            className={cls(
                                style.icOperation,
                                isPlaying ? style.icPause : ''
                            )}
                        />
                        <Svg
                            onClick={handlePlayNext}
                            src={icNext}
                            className={cls(
                                style.icOperation,
                                style.icNext
                            )}
                        />
                    </div>
                </div>
            ) }
        </Fragment>
    )
}

export default Player