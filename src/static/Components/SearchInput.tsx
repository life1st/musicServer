import * as React from 'react'
import cls from 'classnames'
import { Svg } from './Svg'
import { useFocus } from '../hooks/useFocus'

const { useState, useMemo, useRef, useEffect } = React

interface Props {
  onSearch: (val: string) => void;
  onClear: () => void;
  autoFocus?: boolean;
  initText?: string;
  placeholder?: string;
  rightNode?: React.ReactNode;
  className?: string;
}

export const SearchInput = (props: Props) => {
  const {
    onSearch,
    onClear,
    autoFocus = true,
    initText = '',
    placeholder = '搜索歌曲、歌手或专辑...',
    rightNode,
    className,
  } = props
  const [ searchText, setSearchText ] = useState<string>(initText)

  const searchInputRef = useRef<HTMLInputElement>(null)
  useFocus(autoFocus ? searchInputRef : undefined)

  useEffect(() => {
    setSearchText(initText)
  }, [initText])

  const handleChange = (e) => {
    const val = e.target.value
    setSearchText(val)
    if (!val) {
      onClear?.()
    }
  }

  const handleKeyUp = (e) => {
    if (e.key.toLowerCase() === 'enter') {
      e.preventDefault()
      onSearch?.(searchText)
    }
  }
  const handleClear = () => {
    setSearchText('')
    onClear?.()
  }

  const showClear = useMemo(() => searchText.length, [searchText])
  return (
    <div
      className={cls(
        'flex items-center gap-[10px] py-[10px] px-4 bg-surface border-b border-border shrink-0 box-border',
        className,
      )}
    >
      <div className="flex-1 min-w-0 h-10 rounded-[var(--radius-md)] bg-surface-elevated border border-border flex justify-start items-center px-[10px] gap-2 box-border transition-[border-color,box-shadow] duration-150 ease-in-out focus-within:border-accent focus-within:shadow-[0_0_0_2px_var(--accent-soft)]">
        <Svg src={require('../imgs/ic-search.svg')} className="w-[18px] h-[18px] text-text-muted cursor-pointer shrink-0" />
        <input
          className="w-full h-full border-0 outline-none bg-transparent text-sm text-text placeholder:text-text-muted"
          type="text"
          placeholder={placeholder}
          value={searchText}
          onChange={handleChange}
          onKeyUp={handleKeyUp}
          ref={searchInputRef}
        />
        { showClear ? (
          <Svg
            src={require('../imgs/ic-cross.svg')}
            onClick={handleClear}
            className="w-[18px] h-[18px] text-text-muted cursor-pointer shrink-0 transition-colors duration-150 ease-in-out hover:text-text"
          />
        ) : null }
      </div>
      {rightNode ? <div className="flex items-center shrink-0">{rightNode}</div> : null}
    </div>
  )
}
