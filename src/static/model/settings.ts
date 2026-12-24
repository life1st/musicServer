import { atom } from 'jotai'
import type { LibraryTask, TaskLogEntry } from '../API'
import {
  getStoredDynamicCoverAccent,
  getStoredLosslessTranscode,
  getStoredThemeMode,
  type ThemeMode,
} from '../utils/darkmodeHelper'

export type SseState = 'connecting' | 'connected' | 'reconnecting'

export const themeModeAtom = atom(getStoredThemeMode() as ThemeMode)
export const dynamicCoverAccentAtom = atom(getStoredDynamicCoverAccent())
export const losslessTranscodeAtom = atom(getStoredLosslessTranscode())
export const settingModalOpenAtom = atom(false)
export const settingModalFocusLogsAtom = atom(false)
export const settingModalFocusErrorsAtom = atom(false)

export const libraryRefreshKeyAtom = atom(0)
export const albumRefreshKeyAtom = atom(0)
export const artistRefreshKeyAtom = atom(0)

export const currentTaskAtom = atom(null as LibraryTask | null)
export const lastTaskAtom = atom(null as LibraryTask | null)
export const taskLogsAtom = atom([] as TaskLogEntry[])
export const sseStateAtom = atom('connecting' as SseState)
