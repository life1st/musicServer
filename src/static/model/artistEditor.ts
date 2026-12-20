import { atom } from 'jotai'

export const artistState = atom<{
  name: string;
  cover: string;
}>({
  name: '',
  cover: '',
})
