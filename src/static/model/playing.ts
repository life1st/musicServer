import { atom } from 'jotai'
import { Music } from '../../types/Music'

const INFINITE_PLAY_STORAGE_KEY = 'mies_infinite_play'

function readInitialInfinitePlay(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage?.getItem(INFINITE_PLAY_STORAGE_KEY) === '1'
  } catch {
    return false
  }
}

const infinitePlayBaseAtom = atom<boolean>(readInitialInfinitePlay())

export const infinitePlayAtom = atom(
  (get) => get(infinitePlayBaseAtom),
  (_get, set, next: boolean) => {
    set(infinitePlayBaseAtom, next)
    try {
      if (typeof window !== 'undefined') {
        window.localStorage?.setItem(INFINITE_PLAY_STORAGE_KEY, next ? '1' : '0')
      }
    } catch {
      // ignore storage errors
    }
  }
)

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
