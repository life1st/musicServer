import * as React from 'react'
import cls from 'classnames'
import { mountModal } from './portal'

interface Option {
  text: string;
  action: () => void;
}

const Confirm = ({
  title,
  content,
  options,
  resolve,
  dispose,
}: {
  title: string;
  content?: React.ReactNode;
  options: Option[];
  resolve: (result: boolean) => void;
  dispose: () => void;
}) => {
  const close = (result: boolean) => {
    resolve(result)
    dispose()
  }
  return (
    <div
      className="fixed inset-0 z-[1100] bg-overlay backdrop-blur-[3px] flex items-center justify-center p-5 box-border"
      onClick={() => close(false)}
    >
      <div
        className={cls(
          'w-full rounded-[var(--radius-lg)] border border-border overflow-hidden bg-surface text-text shadow-[var(--shadow-lg)]',
          content ? 'max-w-[400px]' : 'max-w-[300px]',
        )}
        onClick={e => e.stopPropagation()}
      >
        {title ? (
          <p className="text-[13px] font-semibold text-text-secondary leading-[1.45] py-3 px-4 text-center border-b border-border whitespace-pre-line">
            {title}
          </p>
        ) : null}
        {content ? (
          <div className="py-3 px-4 text-xs text-text-secondary leading-normal border-b border-border max-h-[220px] overflow-y-auto">
            {content}
          </div>
        ) : null}
        <ul>
          {options.map(op => (
            <li
              className="min-h-[44px] text-sm font-medium leading-[1.4] py-[10px] px-4 box-border flex items-center justify-center text-text cursor-pointer border-b border-border last:border-b-0 transition-colors duration-150 ease-in-out hover:bg-surface-elevated hover:text-accent"
              key={op.text}
              onClick={() => {
                op.action?.()
                close(true)
              }}
            >
              {op.text}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}

export const confirm = (config: {
  unmountDelay?: number;
  title?: string;
  content?: React.ReactNode;
  options: Option[];
}) => {
  const {
    unmountDelay = 100,
    title = '',
    content,
    options = [],
  } = config || {}
  return mountModal<boolean>(
    ({ resolve, dispose }) => (
      <Confirm title={title} content={content} options={options} resolve={resolve} dispose={dispose} />
    ),
    unmountDelay,
  )
}
