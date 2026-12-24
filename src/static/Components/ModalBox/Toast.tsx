import * as React from 'react'
import cls from 'classnames'
import * as style from './Toast.module.less'
import { mountModal } from './portal'

const { useEffect, useState } = React

export type ToastType = 'info' | 'success' | 'warning' | 'error'

export interface ToastAction {
  label: string;
  onClick: () => void;
}

const Toast = (props: {
  text: string;
  type?: ToastType;
  action?: ToastAction;
  dispose: () => void;
  resolve: () => void;
}) => {
  const { text, type = 'info', action, dispose, resolve } = props
  const [dismissed, setDismissed] = useState(false)
  useEffect(() => {
    resolve()
    dispose()
  }, [dispose, resolve])
  if (dismissed) return null
  return (
    <div className={style.wrapper}>
      <div className={cls(style.toast, action && style.toastInteractive)}>
        {type !== 'info' && (
          <span className={cls(style.dot, style[`dot_${type}`])} />
        )}
        <span className={style.text}>{text}</span>
        {action && (
          <button
            type="button"
            className={style.actionBtn}
            onClick={() => {
              setDismissed(true)
              action.onClick()
            }}
          >
            {action.label}
          </button>
        )}
      </div>
    </div>
  )
}

export const toast = (config: {
  unmountDelay?: number;
  text?: string;
  type?: ToastType;
  action?: ToastAction;
}) => {
  const {
    unmountDelay = config.action ? 5000 : 2600,
    text = '',
    type = 'info',
    action,
  } = config
  return mountModal<void>(
    ({ resolve, dispose }) => (
      <Toast text={text} type={type} action={action} resolve={resolve} dispose={dispose} />
    ),
    unmountDelay,
  )
}
