import * as React from 'react'
import cls from 'classnames'
import { Svg } from './Svg'

const { useEffect, useState, useRef, Fragment } = React

interface Props {
  src: string;
  defaultSrc?: string;
  className?: string;
  style?: React.CSSProperties;
  disablePreview?: boolean;
  onClick?: () => void;
  onUpdate?: (imgNode: HTMLImageElement) => void;
}

const icCoverDefault = require('../imgs/ic-album-default.svg')

const Cover = (props: Props) => {
  const { src, defaultSrc = icCoverDefault, className = '', style, disablePreview = false } = props
  const { onClick, onUpdate } = props
  const [showPreview, setPreviewState] = useState(false)
  const [url, setUrl] = useState('')
  const coverRef = useRef<HTMLImageElement | null>(null)

  const handleClick = () => {
    if (onClick) {
      onClick()
    } else if (!disablePreview) {
      setPreviewState(prev => !prev)
    }
  }

  const handleClickPreview = () => {
    if (showPreview) {
      setPreviewState(false)
    }
  }

  const handleLoadError = () => {
    if (url !== defaultSrc) {
      setUrl(defaultSrc)
    }
  }

  const handleImgLoaded = () => {
    if (coverRef.current && url !== defaultSrc) {
      onUpdate?.(coverRef.current)
    }
  }

  useEffect(() => {
    if (!src || src.includes('undefined') || src.includes('null')) {
      setUrl(defaultSrc)
    } else {
      setUrl(src)
    }
  }, [src, defaultSrc])

  const previewClass = 'm-2 w-full max-w-[600px] object-contain rounded-[6px] overflow-hidden border border-[#ccc] shadow-[1px_1px_4px_#666] bg-white opacity-100 transition-[opacity,transform] duration-200 ease-out starting:opacity-0 starting:scale-0'
  const coverClass = cls(
    className,
    'transition-opacity duration-200 bg-surface-elevated object-cover',
    showPreview ? 'opacity-0' : 'opacity-100',
  )

  return (
    <Fragment>
      {!disablePreview && showPreview ? (
        <div
          className="fixed inset-0 w-full h-full flex justify-center items-center z-20 opacity-100 bg-black/60 transition-[background-color,opacity] duration-300 starting:opacity-0 starting:bg-transparent"
          onClick={handleClickPreview}
        >
          {url ? (
            <img
              onError={handleLoadError}
              className={previewClass}
              src={url}
              style={style}
              decoding="async"
            />
          ) : (
            <Svg
              src={defaultSrc}
              className={previewClass}
            />
          )}
        </div>
      ) : null}
      {url ? (
        <img
          ref={coverRef}
          onClick={handleClick}
          onError={handleLoadError}
          onLoad={handleImgLoaded}
          className={coverClass}
          src={url}
          style={style}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <Svg
          src={defaultSrc}
          className={coverClass}
        />
      )}
    </Fragment>
  )
}

export default Cover
