import * as React from 'react'
import * as style from './Player.module.less'

const { Fragment, memo } = React

export const ProgressBar = memo(
  ({
    progressPercent,
    progressRef,
  }: {
    progressPercent: number
    progressRef: React.RefObject<HTMLDivElement | null>
  }) => (
    <div className={style.progressContainer} ref={progressRef}>
      <div className={style.progress} style={{ width: `${progressPercent}%` }} />
      <div className={style.progressDot} style={{ left: `${progressPercent}%` }} />
    </div>
  )
)

export const TimeBar = memo(
  ({
    hasMusic,
    current,
    duration,
  }: {
    hasMusic: boolean
    current: string
    duration: string
  }) => (
    <div className={style.timeContainer}>
      {hasMusic ? (
        <Fragment>
          <p>{current}</p>
          <p>{duration}</p>
        </Fragment>
      ) : null}
    </div>
  )
)

export const MiniProgressBar = memo(({ progressPercent }: { progressPercent: number }) => (
  <div className={style.progressContainer}>
    <div className={style.progress} style={{ width: `${progressPercent}%` }} />
  </div>
))
