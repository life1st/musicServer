export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface DynamicAccentTokens {
  darkAccent: string;
  darkAccentSoft: string;
  lightAccent: string;
  lightAccentSoft: string;
}

const MAX_CACHE_ENTRIES = 200
const colorCache = new Map<string, RGB | null>()
let sampleCanvas: HTMLCanvasElement | null = null

export const clamp = (val: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, val))

export const rgbToHsl = (r: number, g: number, b: number): [number, number, number] => {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  const l = (max + min) / 2
  const d = max - min
  if (d === 0) return [0, 0, l]
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === rn) {
    h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
  } else if (max === gn) {
    h = ((bn - rn) / d + 2) * 60
  } else {
    h = ((rn - gn) / d + 4) * 60
  }
  return [h, s, l]
}

export const hslToRgb = (h: number, s: number, l: number): RGB => {
  const hue = ((h % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1))
  const m = l - c / 2
  let r1 = 0
  let g1 = 0
  let b1 = 0
  if (hue < 60) {
    r1 = c; g1 = x
  } else if (hue < 120) {
    r1 = x; g1 = c
  } else if (hue < 180) {
    g1 = c; b1 = x
  } else if (hue < 240) {
    g1 = x; b1 = c
  } else if (hue < 300) {
    r1 = x; b1 = c
  } else {
    r1 = c; b1 = x
  }
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  }
}

export const rgbToHex = ({ r, g, b }: RGB): string =>
  `#${[r, g, b]
    .map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0'))
    .join('')}`

export const rgbToRgba = ({ r, g, b }: RGB, alpha: number): string =>
  `rgba(${clamp(Math.round(r), 0, 255)}, ${clamp(Math.round(g), 0, 255)}, ${clamp(Math.round(b), 0, 255)}, ${alpha})`

const setCache = (key: string, value: RGB | null) => {
  if (colorCache.has(key)) {
    colorCache.delete(key)
  } else if (colorCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = colorCache.keys().next().value
    if (oldest !== undefined) colorCache.delete(oldest)
  }
  colorCache.set(key, value)
}

export const extractCoverDominantRgb = (imgNode: HTMLImageElement | null): RGB | null => {
  if (!imgNode) return null
  const src = imgNode.currentSrc || imgNode.src || ''
  if (!src || src.includes('ic-album-default') || src.endsWith('.svg')) {
    return null
  }
  if (colorCache.has(src)) {
    return colorCache.get(src) ?? null
  }

  const width = imgNode.naturalWidth || imgNode.width || 0
  const height = imgNode.naturalHeight || imgNode.height || 0
  if (width <= 0 || height <= 0) return null

  const size = 48
  if (!sampleCanvas) {
    sampleCanvas = document.createElement('canvas')
  }
  sampleCanvas.width = size
  sampleCanvas.height = size
  const ctx = sampleCanvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null

  try {
    ctx.clearRect(0, 0, size, size)
    ctx.drawImage(imgNode, 0, 0, size, size)
    const { data } = ctx.getImageData(0, 0, size, size)

    const BUCKET_COUNT = 24
    const buckets = Array.from({ length: BUCKET_COUNT }, () => ({
      weight: 0,
      rSum: 0,
      gSum: 0,
      bSum: 0,
    }))

    let fallbackWeight = 0
    let fbR = 0
    let fbG = 0
    let fbB = 0

    for (let i = 0; i + 3 < data.length; i += 4) {
      const a = data[i + 3]
      if (a < 128) continue
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const [h, s, l] = rgbToHsl(r, g, b)

      if (l > 0.08 && l < 0.92) {
        fallbackWeight += 1
        fbR += r
        fbG += g
        fbB += b
      }

      if (l < 0.1 || l > 0.9 || s < 0.12) continue

      const bucketIdx = Math.floor((h / 360) * BUCKET_COUNT) % BUCKET_COUNT
      const weight = (0.35 + s * 1.4) * (1 - Math.abs(l - 0.5) * 0.9)
      const bucket = buckets[bucketIdx]
      bucket.weight += weight
      bucket.rSum += r * weight
      bucket.gSum += g * weight
      bucket.bSum += b * weight
    }

    let bestClusterIdx = -1
    let bestClusterScore = 0
    for (let i = 0; i < BUCKET_COUNT; i++) {
      const prev = buckets[(i - 1 + BUCKET_COUNT) % BUCKET_COUNT].weight
      const curr = buckets[i].weight
      const next = buckets[(i + 1) % BUCKET_COUNT].weight
      const score = curr + 0.5 * (prev + next)
      if (score > bestClusterScore) {
        bestClusterScore = score
        bestClusterIdx = i
      }
    }

    let result: RGB | null = null
    if (bestClusterIdx >= 0 && bestClusterScore > 0) {
      const indices = [
        (bestClusterIdx - 1 + BUCKET_COUNT) % BUCKET_COUNT,
        bestClusterIdx,
        (bestClusterIdx + 1) % BUCKET_COUNT,
      ]
      let totalW = 0
      let rSum = 0
      let gSum = 0
      let bSum = 0
      for (const idx of indices) {
        const b = buckets[idx]
        const factor = idx === bestClusterIdx ? 1 : 0.45
        totalW += b.weight * factor
        rSum += b.rSum * factor
        gSum += b.gSum * factor
        bSum += b.bSum * factor
      }
      if (totalW > 0) {
        result = {
          r: Math.round(rSum / totalW),
          g: Math.round(gSum / totalW),
          b: Math.round(bSum / totalW),
        }
      }
    } else if (fallbackWeight > 0) {
      result = {
        r: Math.round(fbR / fallbackWeight),
        g: Math.round(fbG / fallbackWeight),
        b: Math.round(fbB / fallbackWeight),
      }
    }

    setCache(src, result)
    return result
  } catch {
    return null
  }
}

export const deriveDynamicAccentTokens = (rgb: RGB): DynamicAccentTokens => {
  const [h, s] = rgbToHsl(rgb.r, rgb.g, rgb.b)
  const sat = s < 0.14 ? clamp(s, 0.08, 0.18) : clamp(Math.max(s, 0.5), 0.5, 0.8)
  const darkPrimary = hslToRgb(h, sat, 0.6)
  const lightPrimary = hslToRgb(h, sat, 0.43)
  return {
    darkAccent: rgbToHex(darkPrimary),
    darkAccentSoft: rgbToRgba(darkPrimary, 0.16),
    lightAccent: rgbToHex(lightPrimary),
    lightAccentSoft: rgbToRgba(lightPrimary, 0.12),
  }
}

export const applyDynamicCoverAccent = (rgb: RGB | null, enabled: boolean): void => {
  if (typeof document === 'undefined') return
  const root = document.documentElement.style
  if (!enabled || !rgb) {
    root.removeProperty('--dynamic-accent-dark')
    root.removeProperty('--dynamic-accent-soft-dark')
    root.removeProperty('--dynamic-accent-light')
    root.removeProperty('--dynamic-accent-soft-light')
    return
  }

  const tokens = deriveDynamicAccentTokens(rgb)
  root.setProperty('--dynamic-accent-dark', tokens.darkAccent)
  root.setProperty('--dynamic-accent-soft-dark', tokens.darkAccentSoft)
  root.setProperty('--dynamic-accent-light', tokens.lightAccent)
  root.setProperty('--dynamic-accent-soft-light', tokens.lightAccentSoft)
}
