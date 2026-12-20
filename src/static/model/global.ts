import { atom } from 'recoil'

export const globalData = atom<{
  themeColors: number[][];
  isWideScreen: boolean;
}>({
  key: 'globalData',
  default: {
    themeColors: [],
    isWideScreen: false,
  }
})
