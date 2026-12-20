import * as React from 'react'
import cls from 'classnames'
import * as styl from './styles/Cover.module.less'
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

  return (
    <Fragment>
      {!disablePreview && showPreview ? (
        <div
          className={cls(styl.coverPreviewBox, styl.coverPreviewBoxShow)}
          onClick={handleClickPreview}
        >
          {url ? (
            <img
              onError={handleLoadError}
              className={cls(styl.coverPreview, styl.coverPreviewShow)}
              src={url}
              style={style}
              decoding="async"
            />
          ) : (
            <Svg
              src={defaultSrc}
              className={cls(styl.coverPreview, styl.coverPreviewShow)}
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
          className={cls(className, styl.normalCover, showPreview && styl.hideCover)}
          src={url}
          style={style}
          loading="lazy"
          decoding="async"
        />
      ) : (
        <Svg
          src={defaultSrc}
          className={cls(className, styl.normalCover, showPreview && styl.hideCover)}
        />
      )}
    </Fragment>
  )
}

export default Cover
