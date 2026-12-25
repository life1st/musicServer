import * as React from 'react'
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

const rbsideCls =
  'rounded-[var(--radius-sm)] text-text-secondary cursor-pointer transition-colors duration-150 ease-[ease] hover:bg-surface-elevated hover:text-text'
const btnCommonCls =
  'w-11 h-11 p-2.5 box-border rounded-full text-text cursor-pointer transition-[background-color,transform,color] duration-150 ease-[ease] hover:bg-surface-elevated active:scale-[0.94]'
const btnMainCls =
  'w-14 h-14 p-[14px] box-border rounded-full bg-accent text-white cursor-pointer shadow-[var(--shadow-md)] transition-[opacity,transform] duration-150 ease-[ease] hover:opacity-[0.92] active:scale-[0.95]'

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
      <audio
        controls
        src={info.src || undefined}
        ref={audioRef}
        className="w-0 h-0 absolute -top-[999px] -left-[999px]"
      />
      <div
        className={cls(
          'flex-1 flex flex-col items-center px-5 pb-5 h-full box-border overflow-hidden bg-surface text-text transition-[transform,opacity] duration-[280ms,240ms] [transition-timing-function:cubic-bezier(0.16,1,0.3,1),ease]',
          showLyric ? 'pt-6' : 'pt-14',
          !matchPlaying
            ? 'translate-y-[110%] opacity-0 pointer-events-none absolute top-0 left-0 w-full h-full'
            : 'relative'
        )}
        ref={fullPlayerRef}
      >
        <MemoAudioWave
          ref={waveRef}
          audioRef={audioRef}
          className="absolute inset-0 z-0 pointer-events-none"
          fillColor={waveFillColor}
        />
        {isWideScreen && !matchPlayingRoute ? null : (
          <Svg
            src={require('../../imgs/arrow-down.svg')}
            className="w-9 h-9 p-2 box-border absolute top-[14px] left-[14px] rounded-full text-text-secondary cursor-pointer z-5 transition-colors duration-150 ease-[ease] hover:bg-surface-elevated hover:text-text"
            onClick={naviBack}
          />
        )}
        {showLyric ? (
          <Fragment>
            <div className="w-full px-[52px] box-border flex flex-col items-center shrink-0 mb-2 gap-0.5 z-2">
              {music ? (
                <Fragment>
                  <p
                    className="w-full text-[18px] font-bold text-text leading-[1.35] text-center whitespace-nowrap overflow-hidden text-ellipsis"
                    title={music.title}
                  >
                    {music.title}
                  </p>
                  <PlayerInfo {...(music as Music)} compact />
                </Fragment>
              ) : (
                <p className="w-full text-[18px] font-bold text-text leading-[1.35] text-center whitespace-nowrap overflow-hidden text-ellipsis">
                  {info.title}
                </p>
              )}
            </div>
            <div className="flex-1 min-h-0 w-full flex flex-col overflow-hidden mb-2 z-2">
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
            <div className="relative w-[min(240px,56vw)] h-[min(240px,56vw)] mt-auto mb-8 overflow-visible shrink-0">
              <MemoCover
                onUpdate={handleCoverUpdate}
                src={info.cover}
                className={cls(
                  'relative w-full h-full z-2 rounded-2xl object-cover bg-surface-elevated border border-border transition-[transform,box-shadow] duration-300 ease-[ease]',
                  music ? 'shadow-[var(--shadow-lg)]' : ''
                )}
              />
              {music ? (
                <MemoCover
                  src={info.cover}
                  className="absolute -inset-[12%] w-[124%] h-[124%] blur-[48px] saturate-[1.25] opacity-[0.42] z-0 pointer-events-none rounded-[24px]"
                />
              ) : null}
            </div>
            <div className="flex flex-col items-center justify-center mb-auto overflow-hidden w-full leading-[1.45] shrink-0 gap-1 z-2">
              {music ? (
                <Fragment>
                  <p
                    className="text-[21px] leading-[1.35] w-[88%] font-bold text-text text-center whitespace-nowrap overflow-hidden text-ellipsis"
                    title={music.title}
                  >
                    {music.title}
                  </p>
                  <PlayerInfo {...(music as Music)} />
                  {activeLyricLine?.text ? (
                    <p
                      className="mt-2 w-[86%] min-h-[22px] text-[13px] text-accent text-center whitespace-nowrap overflow-hidden text-ellipsis cursor-pointer opacity-90 transition-opacity duration-150 ease-[ease] hover:opacity-100"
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
        <div className="flex items-center justify-center gap-5 h-[60px] mt-2 mb-4 z-2">
          <Svg src={icNext} className={cls(btnCommonCls, 'rotate-180')} onClick={handlePlayPrev} />
          {isPlaying ? (
            <Svg src={icPause} className={btnMainCls} onClick={handlePause} />
          ) : (
            <Svg src={icPlay} className={btnMainCls} onClick={handlePlay} />
          )}
          <Svg src={icNext} className={btnCommonCls} onClick={handlePlayNext} />
        </div>
        <div className="w-[86%] flex mb-2 shrink-0 justify-between items-center gap-3 z-2">
          <Svg src={icAudioHigh} className="w-[18px] h-[18px] text-text-secondary shrink-0" />
          <div
            className="group h-1 bg-border my-3 mx-1 rounded-[var(--radius-pill)] relative flex-1 cursor-pointer touch-none before:content-[''] before:absolute before:h-[18px] before:left-0 before:w-full before:-top-[9px]"
            ref={volumeRef}
          >
            <div
              className="absolute left-0 top-0 h-1 bg-accent rounded-[var(--radius-pill)]"
              style={{ width: `${volume * 100}%` }}
            />
            <div
              className="absolute -top-[3px] w-2.5 h-2.5 rounded-full bg-accent -translate-x-1/2 transition-transform duration-150 ease-[ease] group-hover:scale-120"
              style={{ left: `${volume * 100}%` }}
            />
          </div>
          <Svg
            src={icCheckList}
            className={cls('w-[34px] h-[34px] p-1.5 box-border shrink-0', rbsideCls)}
            onClick={naviToList}
          />
          <MemoPlaymode mode={playMode} onChange={setPlayMode} className={rbsideCls} />
          <Svg
            src={icLyric}
            className={cls(
              'w-[34px] h-[34px] p-[7px] box-border shrink-0',
              showLyric
                ? 'rounded-[var(--radius-sm)] cursor-pointer transition-colors duration-150 ease-[ease] bg-accent-soft text-accent [&_svg]:fill-accent [&_svg_path[style*=stroke]]:stroke-accent!'
                : rbsideCls
            )}
            onClick={handleOpenLyric}
          />
        </div>
      </div>
      {matchPlaying ? null : (
        <div className="h-[60px] flex justify-between items-center gap-3 relative px-[14px] box-border bg-surface-elevated border-t border-border text-text">
          <MiniProgressBar progressPercent={progressPercent} />
          <MemoCover
            src={info.cover}
            className="w-[42px] h-[42px] rounded-[var(--radius-xs)] object-cover shrink-0 cursor-pointer bg-surface border border-border"
            onClick={naviToFullplayer}
            onUpdate={handleCoverUpdate}
          />
          <div
            className="flex-1 min-w-0 flex flex-col justify-center gap-0.5 cursor-pointer"
            title={info.title}
            onClick={naviToFullplayer}
          >
            <p className="text-sm font-semibold text-text whitespace-nowrap overflow-hidden text-ellipsis leading-[1.3]">
              {music ? music.title : '未在播放'}
            </p>
            <p className="text-xs text-text-secondary whitespace-nowrap overflow-hidden text-ellipsis leading-[1.25]">
              {music ? music.artist || '未知歌手' : '选择一首歌曲开始聆听'}
            </p>
          </div>
          <div className="flex justify-end items-center gap-1.5 shrink-0">
            <Svg
              onClick={isPlaying ? handlePause : handlePlay}
              src={isPlaying ? icPause : icPlay}
              className={cls(
                'w-9 h-9 box-border rounded-full text-text cursor-pointer transition-colors duration-150 ease-[ease] hover:bg-accent-soft hover:text-accent',
                isPlaying ? 'p-[9px]' : 'p-2'
              )}
            />
            <Svg
              onClick={handlePlayNext}
              src={icNext}
              className="w-9 h-9 p-[9px] box-border rounded-full text-text cursor-pointer transition-colors duration-150 ease-[ease] hover:bg-accent-soft hover:text-accent"
            />
          </div>
        </div>
      )}
    </Fragment>
  )
}

export default Player
