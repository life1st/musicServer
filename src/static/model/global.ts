import { atom } from 'jotai'

export const globalData = atom<{
  themeColors: number[][];
  isWideScreen: boolean;
}>({
  themeColors: [],
  isWideScreen: false,
})
