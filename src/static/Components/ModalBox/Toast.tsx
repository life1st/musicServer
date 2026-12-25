import * as React from 'react'
import cls from 'classnames'
import { mountModal } from './portal'

const { useEffect, useState } = React

export type ToastType = 'info' | 'success' | 'warning' | 'error'

export interface ToastAction {
  label: string;
  onClick: () => void;
}

const TOAST_DOT_CLASS: Record<Exclude<ToastType, 'info'>, string> = {
  success: 'bg-[#4ade80]',
  warning: 'bg-[#fbbf24]',
  error: 'bg-[#f87171]',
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
    <div className="fixed left-4 right-4 bottom-[84px] flex justify-center pointer-events-none z-[1200]">
      <div
        className={cls(
          'inline-flex items-center gap-2 max-w-[min(420px,calc(100vw-32px))] px-4 py-[10px] rounded-[20px] bg-toast-bg border border-toast-border text-white text-[13px] font-medium leading-[1.4] shadow-[var(--shadow-md)] backdrop-blur-[8px] transition-[opacity,transform] duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] starting:opacity-0 starting:translate-y-[10px]',
          action && 'pointer-events-auto',
        )}
      >
        {type !== 'info' && (
          <span className={cls('w-2 h-2 rounded-full shrink-0', TOAST_DOT_CLASS[type])} />
        )}
        <span className="break-words">{text}</span>
        {action && (
          <button
            type="button"
            className="border-0 bg-transparent text-[#7fb0ff] text-[13px] font-semibold py-[2px] px-1.5 ml-[2px] rounded-[6px] cursor-pointer shrink-0 whitespace-nowrap transition-colors duration-150 ease-in-out hover:bg-white/12 hover:text-white"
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
