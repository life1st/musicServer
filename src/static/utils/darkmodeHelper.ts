export type ThemeMode = 'system' | 'light' | 'dark'
export type ResolvedTheme = 'light' | 'dark'

const THEME_MODE_KEY = '__music_theme_mode__'
const DYNAMIC_COVER_ACCENT_KEY = '__music_dynamic_cover_accent__'
const LOSSLESS_TRANSCODE_KEY = '__music_lossless_transcode__'
const LEGACY_AUTO_DARK_KEY = '__auto_set_system_color__'
const LEGACY_IS_USING_DARK_KEY = '__is_using_dark_mode__'

const THEME_BG_COLOR: Record<ResolvedTheme, string> = {
  light: '#F4F6FA',
  dark: '#0E0F13',
}

let mediaQueryList: MediaQueryList | null = null
let mediaQueryListener: ((e: MediaQueryListEvent) => void) | null = null
let currentMode: ThemeMode = 'system'

export const getStoredThemeMode = (): ThemeMode => {
  try {
    const saved = localStorage.getItem(THEME_MODE_KEY)
    if (saved === 'system' || saved === 'light' || saved === 'dark') {
      return saved
    }
    // 兼容旧版 darkreader 本地配置
    const legacyAuto = localStorage.getItem(LEGACY_AUTO_DARK_KEY)
    if (legacyAuto === '0') {
      const legacyDark = localStorage.getItem(LEGACY_IS_USING_DARK_KEY) === '1'
      return legacyDark ? 'dark' : 'light'
    }
  } catch {
    // ignore storage errors
  }
  return 'system'
}

export const saveThemeMode = (mode: ThemeMode): void => {
  try {
    localStorage.setItem(THEME_MODE_KEY, mode)
  } catch {
    // ignore storage errors
  }
}

export const getStoredDynamicCoverAccent = (): boolean => {
  try {
    const saved = localStorage.getItem(DYNAMIC_COVER_ACCENT_KEY)
    if (saved === '0') return false
    if (saved === '1') return true
  } catch {
    // ignore storage errors
  }
  return true
}

export const saveDynamicCoverAccent = (enabled: boolean): void => {
  try {
    localStorage.setItem(DYNAMIC_COVER_ACCENT_KEY, enabled ? '1' : '0')
  } catch {
    // ignore storage errors
  }
}

export const getStoredLosslessTranscode = (): boolean => {
  try {
    const saved = localStorage.getItem(LOSSLESS_TRANSCODE_KEY)
    if (saved === '0') return false
    if (saved === '1') return true
  } catch {
    // ignore storage errors
  }
  return true
}

export const saveLosslessTranscode = (enabled: boolean): void => {
  try {
    localStorage.setItem(LOSSLESS_TRANSCODE_KEY, enabled ? '1' : '0')
  } catch {
    // ignore storage errors
  }
}

export const resolveTheme = (mode: ThemeMode): ResolvedTheme => {
  if (mode === 'dark') return 'dark'
  if (mode === 'light') return 'light'
  // 默认跟随系统，无法检测时回退浅色
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    if (mq && mq.matches) {
      return 'dark'
    }
  }
  return 'light'
}

const syncDomTheme = (resolved: ResolvedTheme): void => {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = resolved
  document.documentElement.style.colorScheme = resolved

  let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) {
    meta = document.createElement('meta')
    meta.name = 'theme-color'
    document.head.appendChild(meta)
  }
  meta.content = THEME_BG_COLOR[resolved]
}

const detachSystemListener = (): void => {
  if (mediaQueryList && mediaQueryListener) {
    if (typeof mediaQueryList.removeEventListener === 'function') {
      mediaQueryList.removeEventListener('change', mediaQueryListener)
    } else if (typeof mediaQueryList.removeListener === 'function') {
      mediaQueryList.removeListener(mediaQueryListener)
    }
  }
  mediaQueryList = null
  mediaQueryListener = null
}

export const applyThemeMode = (mode: ThemeMode): ResolvedTheme => {
  currentMode = mode
  saveThemeMode(mode)
  detachSystemListener()

  const resolved = resolveTheme(mode)
  syncDomTheme(resolved)

  if (mode === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaQueryList = window.matchMedia('(prefers-color-scheme: dark)')
    mediaQueryListener = () => {
      if (currentMode === 'system') {
        syncDomTheme(resolveTheme('system'))
      }
    }
    if (typeof mediaQueryList.addEventListener === 'function') {
      mediaQueryList.addEventListener('change', mediaQueryListener)
    } else if (typeof mediaQueryList.addListener === 'function') {
      mediaQueryList.addListener(mediaQueryListener)
    }
  }

  return resolved
}

export const darkModeSupport = (): ResolvedTheme => {
  const mode = getStoredThemeMode()
  return applyThemeMode(mode)
}
