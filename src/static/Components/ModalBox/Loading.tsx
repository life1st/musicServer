import * as React from 'react'
import clx from 'classnames'
import { Svg } from '../Svg'
import { mountModal } from './portal'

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
    <div
      className={clx(
        isFullPage && 'fixed inset-0 bg-overlay backdrop-blur-[3px] flex justify-center items-center select-none z-[1150]',
      )}
    >
      <div className="min-w-[120px] py-5 px-6 flex flex-col items-center justify-center gap-[10px] rounded-[var(--radius-lg)] bg-surface border border-border shadow-[var(--shadow-lg)]">
        <Svg src={require('../../imgs/ic-loading.svg')} className="w-10 h-10 text-accent" defaultColor={false} />
        <p className="text-center text-[13px] text-text-secondary">{text}</p>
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

  void mountModal<void>(({ dispose, resolve }) => (
    <Loading
      text={text}
      isFullPage={isFullPage}
      emitFinish={(_finishFn: () => void) => {
        finishFn = _finishFn
        if (closed) {
          _finishFn()
          resolve()
        }
      }}
      dispose={() => {
        dispose()
        resolve()
      }}
    />
  ), 1)

  return () => {
    if (closed) return
    closed = true
    finishFn?.()
  }
}
