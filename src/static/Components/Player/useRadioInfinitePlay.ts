import * as React from 'react'
import { useSetAtom } from 'jotai'
import { getRadioNext } from '../../API/analyticsApi'
import { playingState } from '../../model/playing'
import type { Music } from '../../../types/Music'
import { PLAY_MODE } from './Playmode'

const { useEffect, useRef } = React

interface UseRadioInfinitePlayOptions {
  infinitePlay: boolean
  playMode: PLAY_MODE
  curIndex: number | null
  list: Music[]
}

export function useRadioInfinitePlay({
  infinitePlay,
  playMode,
  curIndex,
  list,
}: UseRadioInfinitePlayOptions) {
  const setPlaying = useSetAtom(playingState)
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
}
