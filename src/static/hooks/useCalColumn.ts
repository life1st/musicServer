import { useEffect, useState } from 'react'

type ColumnContainer = {
  clientWidth?: number;
  getElement?: () => HTMLElement | null;
}

const resolveElement = (target: ColumnContainer | HTMLElement | null | undefined): HTMLElement | null => {
  if (!target) return null
  if ('getElement' in target && typeof target.getElement === 'function') {
    return target.getElement()
  }
  if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) {
    return target
  }
  return null
}

const computeInnerWidth = (target: ColumnContainer | HTMLElement | null | undefined): number => {
  if (!target) return 0
  const el = resolveElement(target)
  if (el) {
    const style = typeof window !== 'undefined' ? window.getComputedStyle(el) : null
    const padLeft = style ? parseFloat(style.paddingLeft) || 0 : 0
    const padRight = style ? parseFloat(style.paddingRight) || 0 : 0
    return Math.max(0, el.clientWidth - padLeft - padRight)
  }
  return Math.max(0, (target.clientWidth ?? 0) - 16)
}

export const useCalColumn = ({
  baseWidth,
  minColumn = 1,
  containerRef,
}: {
  baseWidth: number;
  minColumn?: number;
  containerRef: React.RefObject<ColumnContainer | HTMLElement | null | undefined>;
}) => {
  const [domReady, setDomReady] = useState(Boolean(containerRef.current))
  const [width, setWidth] = useState(baseWidth)

  useEffect(() => {
    const target = containerRef.current
    const isReady = Boolean(target)
    setDomReady(isReady)
    if (!target) return

    const recalculate = () => {
      const innerWidth = computeInnerWidth(containerRef.current)
      if (innerWidth <= 0) return
      const safeMinColumn = Math.max(1, minColumn)
      const columns = Math.max(Math.floor(innerWidth / baseWidth), safeMinColumn)
      const nextWidth = Math.floor(innerWidth / columns)
      if (nextWidth > 0) {
        setWidth(nextWidth)
      }
    }

    recalculate()
    const rafId = typeof window !== 'undefined' ? window.requestAnimationFrame(recalculate) : 0

    const el = resolveElement(target)
    let observer: ResizeObserver | null = null
    if (el && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(recalculate)
      observer.observe(el)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', recalculate)
    }

    return () => {
      if (rafId && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId)
      }
      observer?.disconnect()
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', recalculate)
      }
    }
  }, [containerRef, baseWidth, minColumn])

  return { columnWidth: width, isDomReady: domReady }
}
