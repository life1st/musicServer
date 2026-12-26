export const colorStr2rgbaArr = (str: string): number[] | null => {
  if (!str || typeof str !== 'string') {
    return null
  }
  if (str.includes('rgba')) {
    const cleaned = str.replace('rgba(', '').replace(')', '')
    const parts = cleaned.split(',').map(v => Number(v.trim()))
    return parts.length === 4 && parts.every(Number.isFinite) ? parts : null
  }
  if (str.includes('rgb')) {
    const cleaned = str.replace('rgb(', '').replace(')', '')
    const parts = cleaned.split(',').map(v => Number(v.trim()))
    return parts.length === 3 && parts.every(Number.isFinite) ? parts : null
  }

  console.error('parse error, invalid rgb | rgba color string:', str)
  return null
}

export const genColorStrByrgbaArr = (arr: number[]): string | null => {
  if (arr.length === 3) {
    return `rgb(${arr.join(',')})`
  }
  if (arr.length === 4) {
    return `rgba(${arr.join(',')})`
  }

  console.error('provide array length not like colors:', arr)
  return null
}

export const genColorStrByColors = (colorArr1: number[] | null, colorArr2: number[]): string => {
  if (!colorArr1 || colorArr1.length < 3) {
    return ''
  }
  const color = colorArr1.map((c, i) => {
    const next = Number(c) + Number(colorArr2[i] ?? 0)
    if (i < 3) {
      return Math.max(0, Math.min(255, Math.round(next)))
    }
    return Math.max(0, Math.min(1, Number(next.toFixed(2))))
  })
  return genColorStrByrgbaArr(color) || ''
}

let cachedCanvas: HTMLCanvasElement | null = null

export const getImgThemeColors = (imgNode: HTMLImageElement | null): number[][] => {
  if (!imgNode) {
    return []
  }
  const width = imgNode.naturalWidth || imgNode.width || 0
  const height = imgNode.naturalHeight || imgNode.height || 0
  if (width <= 0 || height <= 0) {
    return []
  }

  const w = 24
  const h = Math.max(1, Math.round((height * w) / width))

  if (!cachedCanvas) {
    cachedCanvas = document.createElement('canvas')
  }
  cachedCanvas.width = w
  cachedCanvas.height = h

  const ctx = cachedCanvas.getContext('2d')
  if (!ctx) {
    return []
  }

  ctx.clearRect(0, 0, w, h)
  ctx.drawImage(imgNode, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h).data

  const rgbRange = 42
  const reducedPixels: number[][] = []
  const reducePCount: number[] = []
  const isClose = (c1: number, c2: number) => Math.abs(c1 - c2) < rgbRange

  for (let i = 0; i + 3 < data.length; i += 4) {
    const r = data[i]
    const g = data[i + 1]
    const b = data[i + 2]
    const a = data[i + 3]

    if (a < 16) continue
    const isNearWhiteOrBlack = [r, g, b].every(c => c > 240 || c < 15)
    if (isNearWhiteOrBlack) {
      continue
    }

    let matchedIdx = -1
    for (let j = 0; j < reducedPixels.length; j++) {
      const rp = reducedPixels[j]
      if (isClose(rp[0], r) && isClose(rp[1], g) && isClose(rp[2], b)) {
        matchedIdx = j
        break
      }
    }

    if (matchedIdx >= 0) {
      reducePCount[matchedIdx]++
    } else {
      reducedPixels.push([r, g, b, a])
      reducePCount.push(1)
    }
  }

  return reducedPixels
    .map((pixel, idx) => ({ pixel, count: reducePCount[idx] }))
    .sort((a, b) => b.count - a.count)
    .map(item => item.pixel)
}
