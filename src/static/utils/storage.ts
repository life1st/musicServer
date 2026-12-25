export const readStorage = (key: string): string => {
  try {
    if (typeof window === 'undefined') return ''
    return window.localStorage?.getItem(key) || ''
  } catch {
    return ''
  }
}

export const writeStorage = (key: string, value: string): void => {
  try {
    if (typeof window === 'undefined') return
    const trimmed = value.trim()
    if (trimmed) {
      window.localStorage?.setItem(key, trimmed)
    } else {
      window.localStorage?.removeItem(key)
    }
  } catch {
    // ignore storage errors
  }
}
