import * as React from 'react'
import axios from 'axios'
import { useNavigate } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import ArtistAvatar from '../Components/ArtistAvatar'
import { Scroller } from '../Components/Scroller'
import { ROUTES } from '../consts'
import Navibar from '../Components/Navibar'
import { confirm } from '../Components/ModalBox/Confirm'
import { artistState } from '../model/artistEditor'
import { useCalColumn } from '../hooks/useCalColumn'
import { artistRefreshKeyAtom, settingModalOpenAtom } from '../model/settings'
import { filterWebArtists, type WebArtistItem } from '../utils/artistHelpers'

const { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } = React

type SortMode = 'pinyin' | 'songCount' | 'albumCount'

// Persist list view state & scroll position across detail navigation
let savedScrollTop = 0
let savedSortBy: SortMode = 'pinyin'
let savedAlbumArtistsOnly = false
let savedQuery = ''
let cachedArtistsList: WebArtistItem[] = []

const Artists = () => {
  const naviTo = useNavigate()
  const setArtistState = useSetAtom(artistState)
  const setSettingModalOpen = useSetAtom(settingModalOpenAtom)
  const artistRefreshKey = useAtomValue(artistRefreshKeyAtom)
  const [artists, setArtists] = useState<WebArtistItem[]>(() => cachedArtistsList)
  const [sortBy, setSortBy] = useState<SortMode>(() => savedSortBy)
  const [albumArtistsOnly, setAlbumArtistsOnly] = useState<boolean>(() => savedAlbumArtistsOnly)
  const [query, setQuery] = useState<string>(() => savedQuery)
  const [showIssues, setShowIssues] = useState(false)
  const [issues, setIssues] = useState<Array<{ id: string; title: string; artist?: string; album?: string; metaIssues?: string[] }>>([])
  const [issuesTotal, setIssuesTotal] = useState(0)

  const containerRef = useRef<HTMLElement>(null)
  const restoredScrollRef = useRef(false)
  const BASE_WIDTH = 140
  const MIN_COLUMN = 3
  const { columnWidth, isDomReady } = useCalColumn({
    baseWidth: BASE_WIDTH,
    minColumn: MIN_COLUMN,
    containerRef,
  })

  useEffect(() => {
    savedSortBy = sortBy
  }, [sortBy])

  useEffect(() => {
    savedAlbumArtistsOnly = albumArtistsOnly
  }, [albumArtistsOnly])

  useEffect(() => {
    savedQuery = query
  }, [query])

  const fetchArtists = useCallback(() => {
    const params = new URLSearchParams()
    params.set('sortBy', sortBy)
    if (albumArtistsOnly) params.set('albumArtistsOnly', '1')
    axios.get(`/api/artists?${params.toString()}`).then(resp => {
      if (resp.status === 200 && Array.isArray(resp.data)) {
        cachedArtistsList = resp.data
        setArtists(resp.data)
      }
    }).catch(() => {})
  }, [sortBy, albumArtistsOnly])

  useEffect(() => {
    fetchArtists()
  }, [fetchArtists, artistRefreshKey])

  useEffect(() => {
    if (!showIssues) return
    axios.get('/api/artists/issues?limit=200').then(resp => {
      if (resp.status === 200 && Array.isArray(resp.data?.items)) {
        setIssues(resp.data.items)
        setIssuesTotal(resp.data.total ?? resp.data.items.length)
      }
    }).catch(() => {})
  }, [showIssues, artistRefreshKey])

  const visibleArtists = useMemo(
    () => filterWebArtists(artists, query),
    [artists, query],
  )

  // Track scroll position continuously
  useEffect(() => {
    const el = containerRef.current
    if (!el || showIssues) return
    const onScroll = () => {
      savedScrollTop = el.scrollTop
    }
    el.addEventListener('scroll', onScroll, { passive: true })
    return () => el.removeEventListener('scroll', onScroll)
  }, [showIssues])

  // Restore scroll position once DOM & items are ready
  useLayoutEffect(() => {
    if (restoredScrollRef.current || showIssues || !isDomReady || visibleArtists.length === 0) {
      return
    }
    const el = containerRef.current
    if (!el) return
    restoredScrollRef.current = true
    if (savedScrollTop > 0) {
      el.scrollTop = savedScrollTop
      requestAnimationFrame(() => {
        if (containerRef.current) {
          containerRef.current.scrollTop = savedScrollTop
        }
      })
    }
  }, [isDomReady, showIssues, visibleArtists.length])

  const handleOpenArtist = (artist: WebArtistItem) => {
    if (containerRef.current) {
      savedScrollTop = containerRef.current.scrollTop
    }
    const id = artist.artistId || encodeURIComponent(artist.name)
    naviTo(ROUTES.ARTIST_DETAIL.replace(':artistId', encodeURIComponent(id)), {
      state: { artist },
    })
  }

  const handleDelete = (e: React.MouseEvent, name: string) => {
    e.stopPropagation()
    void confirm({
      title: `确定删除歌手「${name}」？`,
      options: [
        {
          text: '删除',
          action: () => {
            axios.delete(`/api/artist/${encodeURIComponent(name)}`).then(() => {
              fetchArtists()
            })
          },
        },
        { text: '取消', action: () => {} },
      ],
    })
  }

  const handleEdit = (e: React.MouseEvent, name: string) => {
    e.preventDefault()
    e.stopPropagation()
    setArtistState(state => ({
      ...state,
      name,
    }))
    naviTo(ROUTES.ARTIST_EDITOR)
  }

  const filterChipCls = (active: boolean) =>
    `py-[5px] px-3 rounded-[var(--radius-pill)] border text-xs font-medium cursor-pointer select-none transition-[background-color,color,border-color] duration-150 ease-[ease] ${
      active
        ? 'bg-accent text-white border-accent hover:text-white hover:border-accent hover:opacity-[0.92]'
        : 'border-border text-text-secondary bg-surface-elevated hover:text-text hover:border-text-muted'
    }`

  return (
    <>
      <Navibar rightNode={(
        <div className="flex items-center gap-2 h-full">
          <button
            type="button"
            className="py-[5px] px-2.5 rounded-[var(--radius-pill)] bg-surface-elevated border border-border text-text-secondary inline-flex items-center cursor-pointer text-xs font-medium leading-[1.2] transition-colors duration-150 ease-[ease] hover:text-accent hover:border-accent"
            onClick={() => setSettingModalOpen(true)}
          >
            曲库维护
          </button>
        </div>
      )} />
      <div className="flex flex-wrap items-center gap-2 py-2.5 px-4 bg-surface border-b border-border shrink-0">
        <input
          className="flex-1 min-w-[140px] max-w-[260px] h-8 px-3 border border-border rounded-[var(--radius-pill)] text-[13px] text-text outline-none bg-surface-elevated transition-[border-color,box-shadow] duration-150 ease-[ease] placeholder:text-text-muted focus:border-accent focus:shadow-[0_0_0_2px_var(--accent-soft)]"
          placeholder="搜索歌手名称、拼音或别名..."
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <span
          className={filterChipCls(sortBy === 'pinyin')}
          onClick={() => setSortBy('pinyin')}
        >
          拼音
        </span>
        <span
          className={filterChipCls(sortBy === 'songCount')}
          onClick={() => setSortBy('songCount')}
        >
          歌曲数
        </span>
        <span
          className={filterChipCls(sortBy === 'albumCount')}
          onClick={() => setSortBy('albumCount')}
        >
          专辑数
        </span>
        <span
          className={filterChipCls(albumArtistsOnly)}
          onClick={() => setAlbumArtistsOnly(v => !v)}
        >
          仅专辑歌手
        </span>
        <span
          className={filterChipCls(showIssues)}
          onClick={() => setShowIssues(v => !v)}
        >
          异常标签{issuesTotal > 0 ? ` (${issuesTotal})` : ''}
        </span>
      </div>
      {showIssues ? (
        <div className="pt-3 px-4 pb-8 overflow-auto flex-1">
          {issues.length === 0 ? (
            <p className="whitespace-nowrap pt-4 px-2 pb-0 overflow-hidden text-ellipsis w-full box-border text-center text-xs text-text-muted">未发现疑似乱码或缺失歌手标签的曲目</p>
          ) : issues.map(track => (
            <div
              key={track.id}
              className="flex items-center justify-between gap-3 py-[11px] px-3 border-b border-border cursor-pointer transition-colors duration-150 ease-[ease] hover:bg-surface-elevated"
              onClick={() => naviTo(ROUTES.MUSIC_EDITOR.replace(':id', track.id))}
            >
              <div>
                <p className="text-sm font-medium text-text">{track.title}</p>
                <p className="text-xs text-text-secondary mt-0.5">
                  歌手：{track.artist || '（空）'} · 专辑：{track.album || '（空）'}
                </p>
              </div>
              <span className="text-[11px] font-semibold py-[3px] px-[9px] rounded-[var(--radius-pill)] bg-warning-soft text-warning whitespace-nowrap">
                {(track.metaIssues && track.metaIssues.length > 0 ? track.metaIssues.join(', ') : 'missing_artist')} · 去编辑
              </span>
            </div>
          ))}
        </div>
      ) : (
        <Scroller className="flex justify-start flex-wrap content-start items-start pt-3 px-2 pb-6 flex-1 overflow-auto" ref={containerRef}>
          {isDomReady ? (
            visibleArtists.length === 0 ? (
              <div className="w-full py-12 text-center text-sm text-text-muted">
                {query.trim() ? '没有匹配的歌手' : '暂无歌手数据'}
              </div>
            ) : visibleArtists.map(artist => (
              <li
                style={{ width: columnWidth }}
                className="group mb-4 flex flex-col items-center transition-transform duration-[180ms] ease-[ease] box-border cursor-pointer"
                onClick={() => handleOpenArtist(artist)}
                title={artist.name}
                key={artist.artistId || artist.name}
              >
                <div
                  className="relative mb-2 p-2.5 box-border"
                  style={{
                    width: columnWidth,
                    height: columnWidth,
                  }}
                >
                  <ArtistAvatar
                    artist={artist}
                    className="w-full h-full border-2 border-border transition-[transform,border-color] duration-[180ms] ease-[ease] group-hover:scale-[1.03] group-hover:border-accent"
                    monogramTextClass="text-2xl"
                  />
                  <img
                    src={require('../imgs/ic-delete.svg')}
                    title="删除"
                    className="absolute bottom-1 right-9 w-7 h-7 p-1.5 box-border hidden group-hover:inline-flex items-center justify-center rounded-full bg-surface border border-border text-text-secondary shadow-[var(--shadow-sm)] hover:text-danger hover:border-danger"
                    onClick={e => handleDelete(e, artist.name)}
                  />
                  <img
                    src={require('../imgs/ic-edit.svg')}
                    title="编辑"
                    className="absolute bottom-1 right-1 w-7 h-7 p-1.5 box-border hidden group-hover:inline-flex items-center justify-center rounded-full bg-surface border border-border text-text-secondary shadow-[var(--shadow-sm)] hover:text-accent hover:border-accent"
                    onClick={e => handleEdit(e, artist.name)}
                  />
                </div>
                <p className="whitespace-nowrap px-2 overflow-hidden text-ellipsis w-full box-border text-center text-sm font-medium text-text leading-[1.35]">{artist.name}</p>
                {(typeof artist.songCount === 'number' || typeof artist.albumCount === 'number') ? (
                  <p className="whitespace-nowrap pt-0.5 px-2 pb-0 overflow-hidden text-ellipsis w-full box-border text-center text-[11px] text-text-muted">
                    {artist.songCount ?? 0} 首{(artist.albumCount ?? 0) > 0 ? ` · ${artist.albumCount} 专` : ''}
                  </p>
                ) : null}
              </li>
            ))
          ) : null}
        </Scroller>
      )}
    </>
  )
}

export default Artists
