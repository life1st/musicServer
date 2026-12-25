import * as React from 'react'
import { useMemoizedFn } from 'ahooks'
import { useSetAtom } from 'jotai'
import { PLAY_CONTROL } from '../../consts'
import { RESP_STATE } from '../../../shareCommon/consts'
import type { Music } from '../../../types/Music'
import { deleteMusic } from '../../API'
import { playingState } from '../../model/playing'
import { useProgress } from '../../hooks/useProgress'
import type { IAudioWave } from '../AudioWave'
import { PLAY_MODE } from './Playmode'
import { webPlayTracker } from '../../utils/playTracker'

const { useCallback, useEffect, useMemo, useRef, useState } = React

interface UseAudioPlaybackOptions {
  music: Music | null | undefined
  list: Music[]
  curIndex: number | null
  playMode: PLAY_MODE
  waveRef: React.RefObject<IAudioWave | null>
}

export function useAudioPlayback({
  music,
  list,
  curIndex,
  playMode,
  waveRef,
}: UseAudioPlaybackOptions) {
  const setPlaying = useSetAtom(playingState)
  const audioRef = useRef<HTMLAudioElement>(null)
  const fullProgressRef = useRef<HTMLDivElement>(null)
  const volumeRef = useRef<HTMLDivElement>(null)
  const progressMoving = useRef<boolean>(false)
  const curDuration = useRef(0)

  const [isPlaying, setIsPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [volume, setVolume] = useState(1)
  const [progressPercent, setProgressPercent] = useState(0)

  const checkHasMusic = (afterFunc: () => void) => {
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
      }, 300)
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
      setPlaying((prev) => ({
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
      setTimeout(handlePlay, 0)
    } else {
      handlePlayNext()
    }
  })

  const handlePlayError = useMemoizedFn(async () => {
    if (!music) return
    webPlayTracker.finish('error')
    const isSure = confirm(`play ${music.title + '-' + music.artist} error, delete it?`)
    if (isSure) {
      const { status, data } = await deleteMusic(music.id)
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
        setProgressPercent(Number(((currentTime / duration) * 100).toFixed(1)))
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

  const handleProgressSet = useCallback((progress: number) => {
    const clamped = Math.max(0, Math.min(100, progress))
    if (audioRef.current && curDuration.current > 0) {
      const nextTime = (clamped / 100) * curDuration.current
      audioRef.current.currentTime = nextTime
      setTime(nextTime)
      setProgressPercent(clamped)
    }
  }, [])

  const handleSeekToTime = useMemoizedFn((targetTime: number) => {
    const audio = audioRef.current
    if (!audio) return
    const maxDuration =
      Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : curDuration.current
    const clampedTime =
      maxDuration > 0 ? Math.max(0, Math.min(maxDuration, targetTime)) : Math.max(0, targetTime)
    audio.currentTime = clampedTime
    setTime(clampedTime)
    if (maxDuration > 0) {
      curDuration.current = maxDuration
      setProgressPercent(Number(((clampedTime / maxDuration) * 100).toFixed(1)))
    }
  })

  const handleProgressMove = (p: number) => {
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
    },
  })

  const handleVolumeSet = (progress: number) => {
    const clamped = Math.max(0, Math.min(100, progress))
    const percent = clamped / 100
    setVolume(percent)
    if (audioRef.current) {
      audioRef.current.volume = percent
    }
  }

  useProgress({ containerRef: volumeRef, onProgressSet: handleVolumeSet, onMove: handleVolumeSet })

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
        time: '00:00',
      }
    }
    return {
      duration: formatTime(curDuration.current),
      time: formatTime(time),
    }
  }, [time, curDuration.current, music])

  return {
    audioRef,
    fullProgressRef,
    volumeRef,
    isPlaying,
    time,
    volume,
    progressPercent,
    displayTimes,
    handlePlay,
    handlePause,
    handlePlayPrev,
    handlePlayNext,
    handleSeekToTime,
    handleVolumeSet,
  }
}
