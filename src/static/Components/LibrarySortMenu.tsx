import * as React from 'react'
import cls from 'classnames'
import type { LibrarySort } from '../../types/Music'

const { useEffect, useRef, useState } = React

export interface LibrarySortOption {
  value: LibrarySort;
  label: string;
  desc: string;
}

export const LIBRARY_SORT_OPTIONS: LibrarySortOption[] = [
  { value: 'default', label: '默认排序', desc: '按曲库默认顺序' },
  { value: 'latest', label: '最新入库', desc: '按入库/更新时间由新到旧' },
  { value: 'pinyin', label: '拼音排序', desc: '按歌名拼音 A → Z' },
  { value: 'artist', label: '按歌手', desc: '按歌手拼音 A → Z' },
  { value: 'year', label: '按年份', desc: '按发行年份由新到旧' },
]

export const ALBUM_SORT_OPTIONS: LibrarySortOption[] = [
  { value: 'default', label: '默认', desc: '按专辑默认顺序' },
  { value: 'latest', label: '添加时间', desc: '按添加时间由新到旧' },
  { value: 'pinyin', label: '专辑名', desc: '按专辑名拼音 A → Z' },
  { value: 'artist', label: '歌手名', desc: '按歌手拼音 A → Z' },
  { value: 'year', label: '发行年份', desc: '按发行年份由新到旧' },
]

export const getLibrarySortOption = (
  sort: LibrarySort,
  options: LibrarySortOption[] = LIBRARY_SORT_OPTIONS,
): LibrarySortOption => {
  return options.find(opt => opt.value === sort) ?? options[0]
}

export const SortRuleIcon: React.FC<{ sort: LibrarySort; className?: string }> = ({
  sort,
  className = 'w-4 h-4',
}) => {
  switch (sort) {
    case 'latest':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <polyline points="12 7 12 12 15.5 14" />
        </svg>
      )
    case 'pinyin':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <path d="M4 17l3.5-10L11 17" />
          <path d="M5.2 14h4.6" />
          <path d="M14 7h6l-6 10h6" />
        </svg>
      )
    case 'artist':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <circle cx="12" cy="8" r="4" />
          <path d="M5 20c1.2-3.6 4-5.5 7-5.5s5.8 1.9 7 5.5" />
        </svg>
      )
    case 'year':
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <rect x="3" y="5" width="18" height="16" rx="2" />
          <line x1="8" y1="3" x2="8" y2="7" />
          <line x1="16" y1="3" x2="16" y2="7" />
          <line x1="3" y1="10" x2="21" y2="10" />
        </svg>
      )
    case 'default':
    default:
      return (
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
          <line x1="4" y1="6" x2="20" y2="6" />
          <line x1="4" y1="12" x2="15" y2="12" />
          <line x1="4" y1="18" x2="11" y2="18" />
        </svg>
      )
  }
}

interface LibrarySortMenuProps {
  value: LibrarySort;
  onChange: (next: LibrarySort) => void;
  options?: LibrarySortOption[];
  align?: 'left' | 'right';
}

export const LibrarySortMenu: React.FC<LibrarySortMenuProps> = ({
  value,
  onChange,
  options = LIBRARY_SORT_OPTIONS,
  align = 'left',
}) => {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const current = getLibrarySortOption(value, options)

  useEffect(() => {
    if (!open) return
    const handlePointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [open])

  const handleSelect = (next: LibrarySort) => {
    setOpen(false)
    if (next !== value) {
      onChange(next)
    }
  }

  return (
    <div ref={rootRef} className="relative inline-flex items-center">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-label={`排序方式：${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`排序：${current.label}`}
        className="w-8 h-8 rounded-[var(--radius-pill)] border border-transparent bg-transparent text-text-secondary inline-flex items-center justify-center cursor-pointer transition-colors duration-150 ease-[ease] hover:bg-surface-elevated hover:text-text"
      >
        <SortRuleIcon sort={value} className="w-[17px] h-[17px] shrink-0" />
      </button>

      {open ? (
        <div
          role="menu"
          className={cls(
            'absolute top-[calc(100%+6px)] z-40 min-w-[200px] py-1.5 rounded-[var(--radius-md)] bg-surface border border-border shadow-[var(--shadow-md)]',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          {options.map(option => {
            const active = option.value === value
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={active}
                onClick={() => handleSelect(option.value)}
                className={cls(
                  'w-full px-3 py-2 border-0 bg-transparent flex items-center gap-2.5 text-left cursor-pointer transition-colors duration-150 ease-[ease]',
                  active ? 'bg-accent-soft text-accent' : 'text-text hover:bg-surface-elevated',
                )}
              >
                <SortRuleIcon
                  sort={option.value}
                  className={cls('w-4 h-4 shrink-0', active ? 'text-accent' : 'text-text-secondary')}
                />
                <div className="flex-1 min-w-0">
                  <div className="text-[13px] font-medium leading-[1.3]">{option.label}</div>
                  <div className="text-[11px] text-text-muted leading-[1.3] truncate">{option.desc}</div>
                </div>
                {active ? (
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4 shrink-0 text-accent" aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" />
                  </svg>
                ) : null}
              </button>
            )
          })}
        </div>
      ) : null}
    </div>
  )
}
