import * as React from 'react'
import axios from 'axios'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAtomValue, useSetAtom } from 'jotai'
import Navibar from '../Components/Navibar'
import Cover from '../Components/Cover'
import ArtistAvatar from '../Components/ArtistAvatar'
import ArtistMergeModal from '../Components/ArtistMergeModal'
import CoverPickerModal from '../Components/CoverPickerModal'
import Songlist from '../Components/Songlist'
import { EndFix } from '../Components/Scroller'
import { ROUTES } from '../consts'
import { playingState } from '../model/playing'
import { artistRefreshKeyAtom } from '../model/settings'
import { toast } from '../Components/ModalBox/Toast'
import { shuffleList, type WebArtistItem } from '../utils/artistHelpers'
import type { Album } from '../../types/Album'
import type { Music } from '../../types/Music'

const { useEffect, useState, useCallback, useRef } = React

interface ArtistDetailPayload {
  artist: WebArtistItem & { artistId: string };
  albums: Album[];
  songs: Music[];
  appearedSongs: Music[];
}

type DetailTab = 'songs' | 'albums' | 'appeared'

const ArtistDetail = () => {
  const { artistId } = useParams()
  const location = useLocation()
  const naviTo = useNavigate()
  const setPlaying = useSetAtom(playingState)
  const artistRefreshKey = useAtomValue(artistRefreshKeyAtom)
  const setArtistRefreshKey = useSetAtom(artistRefreshKeyAtom)

  const preloadedArtist = (location.state as { artist?: WebArtistItem } | null)?.artist ?? null

  const [detail, setDetail] = useState<ArtistDetailPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<DetailTab>('songs')
  const [refreshingCover, setRefreshingCover] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [mergeOpen, setMergeOpen] = useState(false)
  const [coverPickerOpen, setCoverPickerOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const fetchDetail = useCallback(async (silent = false) => {
    if (!artistId) return
    if (!silent) setLoading(true)
    try {
      const resp = await axios.get(`/api/artist/${encodeURIComponent(artistId)}`)
      if (resp.status === 200 && resp.data?.artist) {
        setDetail(resp.data)
      } else if (!silent) {
        setDetail(null)
      }
    } catch {
      if (!silent) setDetail(null)
    } finally {
      if (!silent) setLoading(false)
    }
  }, [artistId])

  useEffect(() => {
    setTab('songs')
    setDetail(null)
    void fetchDetail(false)
  }, [fetchDetail])

  useEffect(() => {
    if (artistRefreshKey > 0) {
      void fetchDetail(true)
    }
  }, [artistRefreshKey, fetchDetail])

  useEffect(() => {
    if (!menuOpen) return
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false)
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen])

  const artist = detail?.artist ?? preloadedArtist
  const songs = detail?.songs ?? []
  const albums = detail?.albums ?? []
  const appearedSongs = detail?.appearedSongs ?? []
  const activeSongs = tab === 'appeared' ? appearedSongs : songs

  const handlePlayAll = () => {
    const list = activeSongs.length > 0 ? activeSongs : songs
    if (list.length === 0) return
    setPlaying({ list, curIndex: 0 })
  }

  const handleShufflePlay = () => {
    const list = activeSongs.length > 0 ? activeSongs : songs
    if (list.length === 0) return
    setPlaying({ list: shuffleList(list), curIndex: 0 })
  }

  const handleRefreshCover = async () => {
    const targetId = detail?.artist?.artistId || preloadedArtist?.artistId || preloadedArtist?.name
    if (!targetId || refreshingCover) return
    setRefreshingCover(true)
    try {
      const resp = await axios.post(`/api/artist/${encodeURIComponent(targetId)}/refresh-cover`)
      if (resp.data?.status && resp.data?.artist) {
        setDetail(prev => prev ? { ...prev, artist: resp.data.artist } : prev)
        toast({ text: '歌手头像已更新' })
      } else {
        toast({ text: '未找到可用的在线头像' })
      }
    } catch {
      toast({ text: '头像刷新失败', type: 'error' })
    } finally {
      setRefreshingCover(false)
    }
  }

  const handleMerged = (target: WebArtistItem, accepted: boolean) => {
    const sourceName = artist?.name || ''
    toast({
      text: accepted
        ? `已提交合并任务：「${sourceName}」→「${target.name}」，服务端正在后台处理`
        : `已将「${sourceName}」合并到「${target.name}」`,
    })
    const nextId = target.artistId || target.name
    if (nextId) {
      naviTo(ROUTES.ARTIST_DETAIL.replace(':artistId', encodeURIComponent(nextId)), {
        replace: true,
        state: { artist: target },
      })
    }
  }

  const handleItemClick = (list: Music[], idx: number) => {
    setPlaying({ list, curIndex: idx })
  }

  const renderMenuNode = () => {
    if (!artist) return null
    return (
      <div className="relative" ref={menuRef}>
        <button
          type="button"
          onClick={() => setMenuOpen(v => !v)}
          aria-label="更多操作"
          title="更多操作"
          className="w-9 h-9 rounded-full border-none bg-transparent text-text-secondary inline-flex items-center justify-center cursor-pointer transition-colors hover:bg-surface-elevated hover:text-text"
        >
          {refreshingCover ? (
            <svg className="w-4 h-4 animate-spin text-accent" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
              <path className="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v3a5 5 0 00-5 5H4z" />
            </svg>
          ) : (
            <svg className="w-5 h-5" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="5" cy="12" r="2" />
              <circle cx="12" cy="12" r="2" />
              <circle cx="19" cy="12" r="2" />
            </svg>
          )}
        </button>
        {menuOpen && (
          <div className="absolute right-0 top-10 min-w-[160px] rounded-[var(--radius-md)] bg-surface border border-border shadow-[var(--shadow-md)] overflow-hidden z-30">
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                setCoverPickerOpen(true)
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-medium text-text bg-transparent border-none border-b border-border cursor-pointer transition-colors hover:bg-surface-elevated"
            >
              <svg className="w-4 h-4 text-text-secondary shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="M21 15l-5-5L5 21" />
              </svg>
              <span>搜索 / 更换头像</span>
            </button>
            <button
              type="button"
              disabled={refreshingCover}
              onClick={() => {
                setMenuOpen(false)
                void handleRefreshCover()
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-medium text-text bg-transparent border-none border-b border-border cursor-pointer transition-colors hover:bg-surface-elevated disabled:opacity-50"
            >
              <svg className="w-4 h-4 text-text-secondary shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2L12 3z" />
              </svg>
              <span>{refreshingCover ? '正在刷新头像...' : '刷新在线头像'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMenuOpen(false)
                setMergeOpen(true)
              }}
              className="w-full flex items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] font-medium text-text bg-transparent border-none cursor-pointer transition-colors hover:bg-surface-elevated"
            >
              <svg className="w-4 h-4 text-text-secondary shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="18" cy="18" r="3" />
                <circle cx="6" cy="6" r="3" />
                <path d="M6 21V9a9 9 0 0 0 9 9" />
              </svg>
              <span>合并歌手</span>
            </button>
          </div>
        )}
      </div>
    )
  }

  const menuNode = renderMenuNode()

  if (loading && !artist) {
    return (
      <div className="flex flex-col h-full overflow-hidden bg-bg">
        <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} />
        <EndFix showLoading={true} hasMore={true} />
      </div>
    )
  }

  if (!artist) {
    return (
      <div className="flex flex-col h-full overflow-hidden bg-bg">
        <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} />
        <div className="text-center py-12 px-4 text-text-muted text-sm">未找到该歌手</div>
      </div>
    )
  }

  const songCount = detail ? songs.length : (artist.songCount ?? 0)
  const albumCount = detail ? albums.length : (artist.albumCount ?? 0)
  const playDisabled = loading || (activeSongs.length === 0 && songs.length === 0)
  const tabCls = (active: boolean) =>
    `text-sm py-2.5 px-0.5 cursor-pointer border-b-2 transition-colors duration-150 ease-[ease] ${
      active
        ? 'text-accent font-semibold border-accent'
        : 'font-medium text-text-secondary border-transparent hover:text-text'
    }`

  const renderTabContent = () => {
    if (loading && !detail) {
      return <EndFix showLoading={true} hasMore={true} />
    }
    if (tab === 'albums') {
      if (albums.length === 0) {
        return (
          <div className="text-center py-12 px-4 text-text-muted text-sm">
            暂无主唱专辑（可查看全部歌曲或参与合唱）
          </div>
        )
      }
      return (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-[14px] content-start items-start auto-rows-max pt-4 px-5 pb-10 overflow-auto flex-1">
          {albums.map(alb => (
            <div
              key={alb.albumId}
              className="cursor-pointer p-2 rounded-[var(--radius-md)] bg-surface border border-border transition-[transform,border-color] duration-160 ease-[ease] hover:-translate-y-0.5 hover:border-accent"
              onClick={() => naviTo(ROUTES.ALBUM_DETAIL.replace(':albumId', alb.albumId))}
            >
              <Cover
                src={`/file/album_cover/${alb.albumId}`}
                disablePreview={true}
                className="w-full aspect-square rounded-[var(--radius-sm)] object-cover bg-surface-elevated mb-2"
              />
              <p className="text-[13px] font-medium text-text overflow-hidden text-ellipsis whitespace-nowrap">{alb.name}</p>
              {alb.year ? <p className="text-xs text-text-muted mt-0.5">{alb.year}</p> : null}
            </div>
          ))}
        </div>
      )
    }
    return (
      <Songlist
        list={activeSongs}
        hasMore={false}
        showLoading={false}
        onItemClick={(_music, i) => handleItemClick(activeSongs, i)}
        showAlbum={true}
        showTrackNumber={false}
      />
    )
  }

  return (
    <div className="flex flex-col h-full overflow-hidden bg-bg">
      <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} title={artist.name} rightNode={menuNode} />
      <div className="flex items-center gap-5 pt-5 px-6 pb-4 bg-surface shrink-0">
        <ArtistAvatar
          artist={artist}
          previewable={true}
          className="w-[96px] h-[96px] border-2 border-border shadow-[var(--shadow-sm)]"
          monogramTextClass="text-3xl"
        />
        <div className="flex-1 min-w-0">
          <p className="text-[22px] font-bold text-text mb-1 overflow-hidden text-ellipsis whitespace-nowrap">{artist.name}</p>
          <p className="text-[13px] text-text-secondary mb-1">
            {songCount} 首歌曲 · {albumCount} 张专辑
            {appearedSongs.length > 0 ? ` · ${appearedSongs.length} 首合唱` : ''}
          </p>
          {artist.aliases && artist.aliases.length > 0 ? (
            <p className="text-xs text-text-muted mb-2.5 truncate">
              别名：{artist.aliases.join(' / ')}
            </p>
          ) : (
            <div className="h-1.5" />
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={playDisabled}
              className="py-[7px] px-4 rounded-[var(--radius-pill)] border-none bg-accent text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-opacity duration-150 ease-[ease] hover:opacity-90 disabled:opacity-45 disabled:cursor-not-allowed"
              onClick={handlePlayAll}
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
              <span>播放全部</span>
            </button>
            <button
              type="button"
              disabled={playDisabled}
              className="py-[6px] px-4 rounded-[var(--radius-pill)] border border-border bg-surface-elevated text-text text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors duration-150 ease-[ease] hover:border-accent hover:text-accent disabled:opacity-45 disabled:cursor-not-allowed"
              onClick={handleShufflePlay}
            >
              <svg className="w-3.5 h-3.5" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="6 4 20 12 6 20 6 4" />
              </svg>
              <span>随机</span>
            </button>
          </div>
        </div>
      </div>

      <div className="flex gap-5 px-6 bg-surface border-b border-border shrink-0">
        <span className={tabCls(tab === 'songs')} onClick={() => setTab('songs')}>
          全部歌曲 ({songCount})
        </span>
        <span className={tabCls(tab === 'albums')} onClick={() => setTab('albums')}>
          专辑 ({albumCount})
        </span>
        {appearedSongs.length > 0 ? (
          <span className={tabCls(tab === 'appeared')} onClick={() => setTab('appeared')}>
            参与/合唱 ({appearedSongs.length})
          </span>
        ) : null}
      </div>

      {renderTabContent()}

      <ArtistMergeModal
        visible={mergeOpen}
        sourceArtist={artist}
        onClose={() => setMergeOpen(false)}
        onMerged={handleMerged}
      />

      <CoverPickerModal
        open={coverPickerOpen}
        mode="artist"
        targetId={detail?.artist?.artistId || preloadedArtist?.artistId || artist.name}
        initialQuery={artist.name}
        onClose={() => setCoverPickerOpen(false)}
        onApplied={(updated) => {
          if (updated) {
            setDetail(prev => prev ? { ...prev, artist: updated } : prev)
            setArtistRefreshKey(k => k + 1)
          }
        }}
      />
    </div>
  )
}

export default ArtistDetail
