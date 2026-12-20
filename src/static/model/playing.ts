import { atom } from 'jotai'
import { Music } from '../../types/Music'

export const playingState = atom<{
  list: Music[];
  curIndex: number | null;
}>({
  list: [],
  curIndex: null,
})

export const musicState = atom((get) => {
  const { list, curIndex } = get(playingState)

  return {
    music: curIndex === null ? null : list[curIndex],
  }
})
