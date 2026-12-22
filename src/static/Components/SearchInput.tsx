import * as React from 'react'
import * as style from './styles/SearchInput.module.less'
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
    <div className={cls(style.bar, className)}>
      <div className={style.container}>
        <Svg src={require('../imgs/ic-search.svg')} className={style.searchIcon} />
        <input
          className={style.input}
          type="text"
          placeholder={placeholder}
          value={searchText}
          onChange={handleChange}
          onKeyUp={handleKeyUp}
          ref={searchInputRef}
        />
        { showClear ? (
          <Svg src={require('../imgs/ic-cross.svg')} onClick={handleClear} className={style.icClose} />
        ) : null }
      </div>
      {rightNode ? <div className={style.rightNode}>{rightNode}</div> : null}
    </div>
  )
}
