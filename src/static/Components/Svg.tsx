import React, { MouseEventHandler, memo, useEffect, useState } from 'react'
import cls from 'classnames'

interface Props {
  src: string;
  className?: string;
  defaultColor?: boolean;
  onClick?: MouseEventHandler<HTMLDivElement>;
}

const svgCache = new Map<string, string>()
const inFlight = new Map<string, Promise<string>>()

const sanitizeSvgMarkup = (raw: string): string => {
  if (typeof DOMParser === 'undefined') {
    return ''
  }
  const parser = new DOMParser()
  const doc = parser.parseFromString(raw, 'image/svg+xml')
  const svgEl = doc.querySelector('svg')
  if (!svgEl || doc.querySelector('parsererror')) {
    return ''
  }
  svgEl.querySelectorAll('script').forEach(node => node.remove())
  svgEl.querySelectorAll('*').forEach(el => {
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.toLowerCase().startsWith('on')) {
        el.removeAttribute(attr.name)
      }
    }
  })
  return svgEl.outerHTML
}

const fetchSvgMarkup = (src: string): Promise<string> => {
  const cached = svgCache.get(src)
  if (cached !== undefined) {
    return Promise.resolve(cached)
  }
  const existing = inFlight.get(src)
  if (existing) {
    return existing
  }
  const req = fetch(src)
    .then(res => (res.ok ? res.text() : ''))
    .then(raw => {
      const clean = raw ? sanitizeSvgMarkup(raw) : ''
      if (clean) {
        svgCache.set(src, clean)
      }
      return clean
    })
    .catch(() => '')
    .finally(() => {
      inFlight.delete(src)
    })
  inFlight.set(src, req)
  return req
}

const noopFn = () => {}

export const Svg = memo((props: Props) => {
  const { src, className = '', defaultColor = true, onClick = noopFn } = props
  const [markup, setMarkup] = useState<string>(() => (src ? svgCache.get(src) || '' : ''))

  useEffect(() => {
    if (!src) {
      setMarkup('')
      return
    }
    const cached = svgCache.get(src)
    if (cached !== undefined) {
      setMarkup(cached)
      return
    }
    let active = true
    fetchSvgMarkup(src).then(clean => {
      if (active) {
        setMarkup(clean)
      }
    })
    return () => {
      active = false
    }
  }, [src])

  return (
    <div
      onClick={onClick}
      className={cls(
        className,
        'inline-flex items-center justify-center [&_svg]:w-full [&_svg]:h-full [&_svg]:block',
        defaultColor && '[&_svg]:fill-current',
      )}
      dangerouslySetInnerHTML={markup ? { __html: markup } : undefined}
    />
  )
})
