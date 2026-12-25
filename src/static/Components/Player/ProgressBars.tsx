import * as React from 'react'

const { Fragment, memo } = React

export const ProgressBar = memo(
  ({
    progressPercent,
    progressRef,
  }: {
    progressPercent: number
    progressRef: React.RefObject<HTMLDivElement | null>
  }) => (
    <div
      className="group relative w-[86%] h-1 bg-border mt-[14px] mb-2 rounded-[var(--radius-pill)] cursor-pointer touch-none z-2 before:content-[''] before:absolute before:h-5 before:left-0 before:w-full before:-top-2"
      ref={progressRef}
    >
      <div
        className="absolute left-0 top-0 h-1 rounded-[var(--radius-pill)] bg-accent"
        style={{ width: `${progressPercent}%` }}
      />
      <div
        className="absolute -top-1 w-3 h-3 rounded-full bg-accent -translate-x-1/2 shadow-[0_1px_4px_rgba(0,0,0,0.28)] transition-transform duration-150 ease-[ease] group-hover:scale-120"
        style={{ left: `${progressPercent}%` }}
      />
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
    <div className="flex items-center justify-between w-[86%] mb-1.5 text-xs tabular-nums text-text-muted z-2">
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
  <div className="absolute left-0 top-0 h-0.5 w-full bg-border">
    <div
      className="absolute left-0 top-0 h-0.5 bg-accent transition-[width] duration-200 ease-linear"
      style={{ width: `${progressPercent}%` }}
    />
  </div>
))
