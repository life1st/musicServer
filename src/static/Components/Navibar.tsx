import * as React from 'react'
import { useNavigate } from 'react-router-dom'
import cls from 'classnames'
import { Svg } from './Svg'

const Navibar = (props) => {
  const { title, rightNode, className } = props
  const naviTo = useNavigate()
  const {
    onBack = () => { naviTo(-1) }
  } = props
  return (
    <div
      className={cls(
        'flex justify-between items-center h-[52px] px-3 box-border bg-surface-glass border-b border-border backdrop-blur-[12px] shrink-0 z-10',
        className,
      )}
    >
      <div
        className="flex-[0_0_auto] min-w-[64px] h-9 pl-1.5 pr-[10px] rounded-[var(--radius-pill)] inline-flex justify-start items-center gap-[2px] cursor-pointer text-sm font-medium text-text transition-colors duration-150 ease-in-out hover:bg-surface-elevated hover:text-accent"
        onClick={onBack}
      >
        <Svg src={require('../imgs/arrow-down.svg')} className="rotate-90 w-5 h-5" />
        <p>Back</p>
      </div>
      {title ? <div className="flex-auto min-w-0 mx-3 text-base font-semibold text-text text-center truncate">{title}</div> : null}
      <div className="flex-[0_0_auto] min-w-[64px] flex items-center justify-end text-text-secondary">{rightNode}</div>
    </div>
  )
}

export default Navibar