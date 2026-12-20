import * as React from 'react'
import * as style from './Loading.module.less'
import clx from 'classnames'
import { createConfirmation } from 'react-confirm'
import { Svg } from '../Svg'

const { useEffect } = React

const Loading = (props: {
  isFullPage?: boolean;
  dispose: () => void;
  emitFinish: (fn: () => void) => void;
  text: string;
}) => {
  const { isFullPage = true, dispose, emitFinish, text } = props
  useEffect(() => {
    emitFinish(dispose)
  }, [dispose, emitFinish])

  return (
    <div className={clx(isFullPage && style.fullContainer)}>
      <div className={style.loadingWrapper}>
        <Svg src={require('../../imgs/ic-loading.svg')} className={style.icLoading} defaultColor={false} />
        <p className={style.loadingText}>{text}</p>
      </div>
    </div>
  )
}

export const loading = (config?: {
  unmountDelay?: number;
  isFullPage?: boolean;
  text?: string;
}) => {
  const {
    isFullPage = true,
    text = 'loading...',
  } = config || {}
  let finishFn: (() => void) | null = null
  let closed = false

  createConfirmation(Loading, 1)({
    text,
    isFullPage,
    emitFinish: (_finishFn: () => void) => {
      finishFn = _finishFn
      if (closed) {
        _finishFn()
      }
    },
  })

  return () => {
    if (closed) return
    closed = true
    finishFn?.()
  }
}
