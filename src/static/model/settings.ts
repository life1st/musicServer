import { atom } from 'jotai'
import type { ScanLogEntry, ScanStatus } from '../API'
import {
  getStoredDynamicCoverAccent,
  getStoredLosslessTranscode,
  getStoredThemeMode,
  type ThemeMode,
} from '../utils/darkmodeHelper'

export type SseState = 'connecting' | 'connected' | 'reconnecting'
export type ScanMode = 'scan' | 'sync' | 'prune'

export const themeModeAtom = atom(getStoredThemeMode() as ThemeMode)
export const dynamicCoverAccentAtom = atom(getStoredDynamicCoverAccent())
export const losslessTranscodeAtom = atom(getStoredLosslessTranscode())
export const settingModalOpenAtom = atom(false)
export const settingModalFocusLogsAtom = atom(false)

export const libraryRefreshKeyAtom = atom(0)
export const scanStatusAtom = atom(null as ScanStatus | null)
export const scanLogsAtom = atom([] as ScanLogEntry[])
export const scanSseStateAtom = atom('connecting' as SseState)
export const scanModeAtom = atom('scan' as ScanMode)
