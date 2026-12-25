import * as React from 'react'
import cls from 'classnames'
import { Svg } from '../Svg'
import { useMemoizedFn } from 'ahooks'


export enum PLAY_MODE {
  inOrder,
  singleLoop,
  random,
}

interface Props {
  mode: PLAY_MODE
  onChange: (mode: PLAY_MODE) => void
  className?: string
}
const modeList = [PLAY_MODE.inOrder, PLAY_MODE.random, PLAY_MODE.singleLoop]
const icSizeMap: Record<PLAY_MODE, string> = {
  [PLAY_MODE.inOrder]: 'w-[18px] h-[18px]',
  [PLAY_MODE.singleLoop]: 'w-5 h-5',
  [PLAY_MODE.random]: 'w-[17px] h-[17px]',
}
const Playmode = (props: Props) => {
  const { mode = PLAY_MODE.inOrder, onChange = () => {}, className = '' } = props
  const icMap = {
    [PLAY_MODE.inOrder]: require('../../imgs/ic-order.svg'),
    [PLAY_MODE.singleLoop]: require('../../imgs/ic-singleloop.svg'),
    [PLAY_MODE.random]: require('../../imgs/ic-random.svg'),
  }
  const handleChange = useMemoizedFn(() => {
    const i = (modeList.findIndex(m => m === mode) + 1) % modeList.length
    onChange(modeList[i])
  })

  return (
    <div className={cls('flex items-center justify-center w-[34px] h-[34px] overflow-hidden shrink-0', className)}>
      <Svg src={icMap[mode]} onClick={handleChange} className={icSizeMap[mode]} />
    </div>
  )
}

export { Playmode }