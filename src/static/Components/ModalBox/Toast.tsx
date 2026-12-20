import * as React from 'react'
import * as style from './Toast.module.less'
import { mountModal } from './portal'

const { useEffect } = React

const Toast = (props: {
  text: string;
  dispose: () => void;
  resolve: () => void;
}) => {
  const { text, dispose, resolve } = props
  useEffect(() => {
    resolve()
    dispose()
  }, [dispose, resolve])
  return (
    <div className={style.toast}>{text}</div>
  )
}

export const toast = (config: {
  unmountDelay?: number;
  text?: string;
}) => {
  const {
    unmountDelay = 3000,
    text = '',
  } = config
  return mountModal<void>(
    ({ resolve, dispose }) => (
      <Toast text={text} resolve={resolve} dispose={dispose} />
    ),
    unmountDelay,
  )
}
