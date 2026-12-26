import * as React from 'react'
import { useThrottleFn } from 'ahooks'
import { Svg } from './Svg'

const { useRef, useEffect, useImperativeHandle, forwardRef } = React

const EndFix = ({showLoading, hasMore}) => {
  if (showLoading && hasMore) {
    return <div><Svg src={require('../imgs/ic-loading.svg')} className="w-10 h-10 pb-3 pl-3" /></div>
  }
  if (!hasMore) {
    return (
      <div className="text-[10px] flex items-center justify-center self-center py-3 before:content-[''] before:mr-2 before:w-10 before:border-b before:border-[#ccc] before:self-center after:content-[''] after:ml-2 after:w-10 after:border-b after:border-[#ccc] after:self-center">
        <Svg src={require('../imgs/ic-empty.svg')} className="w-5 h-5 mr-1.5" />
        <span className="leading-4">没有了</span>
      </div>
    )
  }
  return null
}
export interface ScrollerHandle {
  clientWidth?: number;
  getElement?: () => HTMLElement | null;
  getScrollTop?: () => number;
  setScrollTop?: (top: number) => void;
}

interface Props {
  onReachEnd?: () => void;
  onScroll?: (scrollTop: number) => void;
  showLoading?: boolean;
  hasMore?: boolean;
  className?: string;
  initScrollTop?: number;
}
const Scroller = forwardRef<ScrollerHandle, React.PropsWithChildren<Props>>((props, ref) => {
  const {
    onReachEnd = () => {},
    onScroll = () => {},
    showLoading,
    hasMore,
    className,
    initScrollTop,
  } = props

  const listRef = useRef<HTMLUListElement>(null)
  const scrollToMemoPosition = () => {
    setTimeout(() => {
      if (initScrollTop && listRef.current) {
        listRef.current.scrollTop = initScrollTop
      }
    }, 0)
  }
  useEffect(() => {
    if (listRef.current) {
      scrollToMemoPosition()
    }
  }, [listRef])
  useImperativeHandle(ref, () => ({
    get clientWidth() {
      return listRef.current?.clientWidth
    },
    getElement: () => listRef.current,
    getScrollTop: () => listRef.current?.scrollTop ?? 0,
    setScrollTop: (top: number) => {
      if (listRef.current) {
        listRef.current.scrollTop = top
      }
    },
  }))
  const { run: handleScroll, cancel, flush} = useThrottleFn(() => {
    if (listRef.current) {
      const { clientHeight, scrollTop, scrollHeight } = listRef.current
      onScroll(scrollTop)
      if (clientHeight + scrollTop >= scrollHeight - 20) {
        onReachEnd?.()
      }
    }
  }, { wait: 300 })

  return (
    <ul ref={listRef} onScroll={handleScroll} className={className}>
      {props.children}
      <li className="basis-full">
        <EndFix showLoading={showLoading} hasMore={hasMore} />
      </li>
    </ul>
  )
})

export { Scroller, EndFix }