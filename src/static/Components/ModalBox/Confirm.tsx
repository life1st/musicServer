import * as React from 'react'
import * as style from './Confirm.module.less'
import { mountModal } from './portal'

interface Option {
  text: string;
  action: () => void;
}

const Confirm = ({
  title,
  options,
  resolve,
  dispose,
}: {
  title: string;
  options: Option[];
  resolve: (result: boolean) => void;
  dispose: () => void;
}) => {
  const close = (result: boolean) => {
    resolve(result)
    dispose()
  }
  return (
    <div className={style.mask} onClick={() => close(true)}>
      <div className={style.confirm} onClick={e => e.stopPropagation()}>
        {title ? <p className={style.title}>{title}</p> : null}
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
  options: Option[];
}) => {
  const {
    unmountDelay = 100,
    title = '',
    options = [],
  } = config || {}
  return mountModal<boolean>(
    ({ resolve, dispose }) => (
      <Confirm title={title} options={options} resolve={resolve} dispose={dispose} />
    ),
    unmountDelay,
  )
}
