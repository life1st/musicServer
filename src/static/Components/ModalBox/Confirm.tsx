import * as React from 'react'
import cls from 'classnames'
import * as style from './Confirm.module.less'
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
    <div className={style.mask} onClick={() => close(false)}>
      <div className={cls(style.confirm, content && style.confirmWide)} onClick={e => e.stopPropagation()}>
        {title ? <p className={style.title}>{title}</p> : null}
        {content ? <div className={style.content}>{content}</div> : null}
        <ul>
          {options.map(op => (
            <li
              className={style.option}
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
