import * as React from 'react'
import cls from 'classnames'
import * as style from './Toast.module.less'
import { mountModal } from './portal'

const { useEffect } = React

export type ToastType = 'info' | 'success' | 'warning' | 'error'

const Toast = (props: {
  text: string;
  type?: ToastType;
  dispose: () => void;
  resolve: () => void;
}) => {
  const { text, type = 'info', dispose, resolve } = props
  useEffect(() => {
    resolve()
    dispose()
  }, [dispose, resolve])
  return (
    <div className={style.wrapper}>
      <div className={style.toast}>
        {type !== 'info' && (
          <span className={cls(style.dot, style[`dot_${type}`])} />
        )}
        <span className={style.text}>{text}</span>
      </div>
    </div>
  )
}

export const toast = (config: {
  unmountDelay?: number;
  text?: string;
  type?: ToastType;
}) => {
  const {
    unmountDelay = 2600,
    text = '',
    type = 'info',
  } = config
  return mountModal<void>(
    ({ resolve, dispose }) => (
      <Toast text={text} type={type} resolve={resolve} dispose={dispose} />
    ),
    unmountDelay,
  )
}
