import * as React from 'react'
import * as style from './Player.module.less'
import { useMatch, useNavigate, useSearchParams } from 'react-router-dom'
import cls from 'classnames'
import { useMemoizedFn } from 'ahooks'
import { useAtomValue, useSetAtom, useAtom } from 'jotai'
import { ROUTES } from '../../consts'
import { infinitePlayAtom, musicState, playingState } from '../../model/playing'
import { globalData } from '../../model/global'
import { dynamicCoverAccentAtom, losslessTranscodeAtom } from '../../model/settings'
import { PLAY_CONTROL } from '../../consts'
import { Music } from '../../../types/Music'
import { getMusicMeta } from '../../API'
import { useShortcuts } from '../../hooks/useShortcuts'
import { useLyrics } from '../../hooks/useLyrics'
import { Svg } from '../Svg'
import Cover from '../Cover'
import PlayerInfo from './PlayerInfo'
import LyricView from './LyricView'
import { AudioWave, IAudioWave } from '../AudioWave'
import { Playmode, PLAY_MODE } from './Playmode'
import { MiniProgressBar, ProgressBar, TimeBar } from './ProgressBars'
import { useAudioPlayback } from './useAudioPlayback'
import { useRadioInfinitePlay } from './useRadioInfinitePlay'
import { getImgThemeColors } from '../../utils/color'
import {
  applyDynamicCoverAccent,
  extractCoverDominantRgb,
  type RGB,
} from '../../utils/coverColor'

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
  onPlayEnd?: (PLAY_CONTROL) => () => void
  onPlayError?: (m: Music) => void
  onPrevSong?: () => void
  onNextSong?: () => void
}

const Player = (_props: IPlayer) => {
  const [searchParams, setSearchParams] = useSearchParams()
  const matchPlayingRoute = useMatch(ROUTES.PLAYING)
  const naviTo = useNavigate()

  const { music } = useAtomValue(musicState)
  const { curIndex, list } = useAtomValue(playingState)
  const [{ themeColors, isWideScreen }, setGlobalData] = useAtom(globalData)
  const dynamicCoverAccent = useAtomValue(dynamicCoverAccentAtom)
  const losslessTranscode = useAtomValue(losslessTranscodeAtom)
  const infinitePlay = useAtomValue(infinitePlayAtom)
  const setPlaying = useSetAtom(playingState)

  const [showLyric, setShowLyric] = useState(false)
  const [playMode, setPlayMode] = useState<PLAY_MODE>(PLAY_MODE.inOrder)
  const waveRef = useRef<IAudioWave>(null)
  const fullPlayerRef = useRef<HTMLDivElement>(null)

  const {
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
  } = useAudioPlayback({ music, list, curIndex, playMode, waveRef })

  useRadioInfinitePlay({ infinitePlay, playMode, curIndex, list })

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
  const naviToList = useMemoizedFn(() => {
    naviTo(ROUTES.PLAYING_LIST)
  })
  const handleOpenLyric = useMemoizedFn(() => {
    setShowLyric((prev) => !prev)
  })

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
        getMusicMeta(musicId).then(({ status, data }) => {
          if (status === 200) {
            setPlaying({ list: [data.music], curIndex: 0 })
          }
        })
      }
    }
  }, [matchPlayingRoute])

  const lastColorCoverRef = useRef<string>('')
  const lastAccentRgbRef = useRef<RGB | null>(null)

  useEffect(() => {
    applyDynamicCoverAccent(music ? lastAccentRgbRef.current : null, dynamicCoverAccent)
  }, [dynamicCoverAccent, music])

  const handleCoverUpdate = useCallback(
    (imgNode: HTMLImageElement | null) => {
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
        setGlobalData((_state) => ({
          ..._state,
          themeColors: colors,
        }))
      }
    },
    [setGlobalData, dynamicCoverAccent]
  )

  useShortcuts({
    space: {
      handler: ({ ctrl }) => {
        if (matchPlaying || ctrl) {
          music ? (isPlaying ? handlePause() : handlePlay()) : null
        }
      },
    },
    arrowdown: {
      handler: () => {
        const nextVolume = volume * 100 - 10
        if (matchPlaying && nextVolume >= 0) {
          handleVolumeSet(nextVolume)
        }
      },
    },
    arrowup: {
      handler: () => {
        const nextVolume = volume * 100 + 10
        if (matchPlaying && nextVolume <= 100) {
          handleVolumeSet(nextVolume)
        }
      },
    },
  })

  const info = useMemo(() => {
    if (!music) {
      return { title: 'No Playing', desc: '', src: '', cover: '' }
    }
    const { album, artist } = music
    const desc = album ? `${artist} - ${album}` : artist
    return {
      title: `${music.title} - ${music.artist}`,
      desc,
      src: `${origin}/file/music/${music.id}${losslessTranscode ? '?transcode=1' : ''}`,
      cover: `${origin}/file/album_cover/${music.albumId}`,
    }
  }, [music, losslessTranscode])

  return (
    <Fragment>
      <audio controls src={info.src || undefined} ref={audioRef} className={style.audioRef} />
      <div
        className={cls(
          style.fullContainer,
          showLyric ? style.lyricMode : '',
          !matchPlaying ? style.hideFull : ''
        )}
        ref={fullPlayerRef}
      >
        <MemoAudioWave
          ref={waveRef}
          audioRef={audioRef}
          className={style.AudioWave}
          fillColor={waveFillColor}
        />
        {isWideScreen && !matchPlayingRoute ? null : (
          <Svg
            src={require('../../imgs/arrow-down.svg')}
            className={style.icCloseFullPlayer}
            onClick={naviBack}
          />
        )}
        {showLyric ? (
          <Fragment>
            <div className={style.lyricHeader}>
              {music ? (
                <Fragment>
                  <p className={style.lyricTitle} title={music.title}>
                    {music.title}
                  </p>
                  <PlayerInfo {...(music as Music)} />
                </Fragment>
              ) : (
                <p className={style.lyricTitle}>{info.title}</p>
              )}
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
              {music ? (
                <Fragment>
                  <p className={style.fullTitle} title={music.title}>
                    {music.title}
                  </p>
                  <PlayerInfo {...(music as Music)} />
                  {activeLyricLine?.text ? (
                    <p
                      className={style.inlineLyricPreview}
                      title={activeLyricLine.text}
                      onClick={handleOpenLyric}
                    >
                      {activeLyricLine.text}
                    </p>
                  ) : null}
                </Fragment>
              ) : (
                <p>{info.title}</p>
              )}
            </div>
          </Fragment>
        )}
        <ProgressBar progressPercent={progressPercent} progressRef={fullProgressRef} />
        <TimeBar
          hasMusic={Boolean(music)}
          current={displayTimes.time}
          duration={displayTimes.duration}
        />
        <div className={style.controlBtns}>
          <Svg src={icNext} className={style.btnPrev} onClick={handlePlayPrev} />
          {isPlaying ? (
            <Svg src={icPause} className={style.btnPause} onClick={handlePause} />
          ) : (
            <Svg src={icPlay} className={style.btnPlay} onClick={handlePlay} />
          )}
          <Svg src={icNext} className={style.btnNext} onClick={handlePlayNext} />
        </div>
        <div className={style.endingContainer}>
          <Svg src={icAudioHigh} className={style.icVolume} />
          <div className={style.volumeContainer} ref={volumeRef}>
            <div className={style.volumeProgress} style={{ width: `${volume * 100}%` }} />
            <div className={style.volumeDot} style={{ left: `${volume * 100}%` }} />
          </div>
          <Svg
            src={icCheckList}
            className={cls(style.icPlayinglist, style.rbside)}
            onClick={naviToList}
          />
          <MemoPlaymode mode={playMode} onChange={setPlayMode} className={style.rbside} />
          <Svg
            src={icLyric}
            className={cls(style.icLyric, style.rbside, showLyric && style.icLyricActive)}
            onClick={handleOpenLyric}
          />
        </div>
      </div>
      {matchPlaying ? null : (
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
            <p className={style.miniArtist}>
              {music ? music.artist || '未知歌手' : '选择一首歌曲开始聆听'}
            </p>
          </div>
          <div className={style.oprations}>
            <Svg
              onClick={isPlaying ? handlePause : handlePlay}
              src={isPlaying ? icPause : icPlay}
              className={cls(style.icOperation, isPlaying ? style.icPause : '')}
            />
            <Svg
              onClick={handlePlayNext}
              src={icNext}
              className={cls(style.icOperation, style.icNext)}
            />
          </div>
        </div>
      )}
    </Fragment>
  )
}

export default Player
