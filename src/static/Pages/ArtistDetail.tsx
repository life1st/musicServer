import * as React from 'react'
import axios from 'axios'
import { useParams, useNavigate } from 'react-router-dom'
import { useSetAtom } from 'jotai'
import Navibar from '../Components/Navibar'
import Cover from '../Components/Cover'
import Songlist from '../Components/Songlist'
import { EndFix } from '../Components/Scroller'
import { ROUTES } from '../consts'
import { playingState } from '../model/playing'
import { toast } from '../Components/ModalBox/Toast'
import type { Album } from '../../types/Album'
import type { Music } from '../../types/Music'

const { useEffect, useState, useCallback } = React

interface ArtistDetailPayload {
  artist: {
    artistId: string;
    name: string;
    cover?: string;
    coverSource?: string;
    songCount?: number;
    albumCount?: number;
    aliases?: string[];
  };
  albums: Album[];
  songs: Music[];
  appearedSongs: Music[];
}

type DetailTab = 'songs' | 'albums' | 'appeared'

const ArtistDetail = () => {
  const { artistId } = useParams()
  const naviTo = useNavigate()
  const setPlaying = useSetAtom(playingState)
  const [detail, setDetail] = useState<ArtistDetailPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState<DetailTab>('songs')
  const [refreshingCover, setRefreshingCover] = useState(false)
  const [merging, setMerging] = useState(false)

  const fetchDetail = useCallback(async () => {
    if (!artistId) return
    setLoading(true)
    try {
      const resp = await axios.get(`/api/artist/${encodeURIComponent(artistId)}`)
      if (resp.status === 200 && resp.data?.artist) {
        setDetail(resp.data)
      }
    } catch {
      setDetail(null)
    } finally {
      setLoading(false)
    }
  }, [artistId])

  useEffect(() => {
    void fetchDetail()
  }, [fetchDetail])

  const handlePlayAll = () => {
    const list = tab === 'appeared' ? (detail?.appearedSongs || []) : (detail?.songs || [])
    if (list.length === 0) return
    setPlaying({ list, curIndex: 0 })
  }

  const handleRefreshCover = async () => {
    if (!detail?.artist?.artistId || refreshingCover) return
    setRefreshingCover(true)
    try {
      const resp = await axios.post(`/api/artist/${encodeURIComponent(detail.artist.artistId)}/refresh-cover`)
      if (resp.data?.status && resp.data?.artist) {
        setDetail(prev => prev ? { ...prev, artist: resp.data.artist } : prev)
        toast({ text: '歌手头像已更新' })
      } else {
        toast({ text: '未找到可用的在线头像' })
      }
    } catch {
      toast({ text: '头像刷新失败' })
    } finally {
      setRefreshingCover(false)
    }
  }

  const handleMerge = async () => {
    if (!detail?.artist || merging) return
    const targetName = window.prompt(`将「${detail.artist.name}」合并到哪个目标歌手？（输入目标歌手名，如：周杰伦）`)
    if (!targetName || !targetName.trim()) return
    setMerging(true)
    try {
      const resp = await axios.post('/api/artists/merge', {
        source: detail.artist.artistId,
        target: targetName.trim(),
      })
      if (resp.data?.status && resp.data?.target?.artistId) {
        toast({
          text: resp.data?.accepted
            ? `已提交合并任务：「${detail.artist.name}」→「${resp.data.target.name}」，服务端正在后台处理`
            : `已将「${detail.artist.name}」合并到「${resp.data.target.name}」`,
        })
        naviTo(ROUTES.ARTIST_DETAIL.replace(':artistId', encodeURIComponent(resp.data.target.artistId)), { replace: true })
      } else {
        toast({ text: resp.data?.error || '合并失败，请确认目标歌手名称存在' })
      }
    } catch (err: any) {
      const respData = err?.response?.data
      if (err?.response?.status === 409) {
        const sec = Number(respData?.estimatedRemainingSeconds || 0)
        const etaText = sec >= 60 ? `${Math.ceil(sec / 60)}分钟` : sec > 0 ? `${sec}秒` : ''
        const mergingName =
          respData?.current?.kind === 'merge_artists'
            ? String(respData?.current?.summary?.sourceName || '')
            : ''
        if (mergingName && etaText) {
          toast({ text: `${mergingName}合并中，请等待约${etaText}后重试` })
        } else if (mergingName) {
          toast({ text: `${mergingName}合并中，请稍后重试` })
        } else if (etaText) {
          toast({ text: `当前有曲库任务进行中，请等待约${etaText}后重试` })
        } else {
          toast({ text: '当前有曲库任务进行中，请稍后重试' })
        }
      } else {
        toast({ text: respData?.error || '合并失败' })
      }
    } finally {
      setMerging(false)
    }
  }

  const handleItemClick = (list: Music[], idx: number) => {
    setPlaying({ list, curIndex: idx })
  }

  if (loading) {
    return (
      <div className="flex flex-col h-full overflow-hidden bg-bg">
        <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} />
        <EndFix showLoading={true} hasMore={true} />
      </div>
    )
  }

  if (!detail) {
    return (
      <div className="flex flex-col h-full overflow-hidden bg-bg">
        <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} />
        <div className="text-center py-12 px-4 text-text-muted text-sm">未找到该歌手</div>
      </div>
    )
  }

  const { artist, albums, songs, appearedSongs } = detail
  const tabCls = (active: boolean) =>
    `text-sm py-2.5 px-0.5 cursor-pointer border-b-2 transition-colors duration-150 ease-[ease] ${
      active
        ? 'text-accent font-semibold border-accent'
        : 'font-medium text-text-secondary border-transparent hover:text-text'
    }`

  return (
    <div className="flex flex-col h-full overflow-hidden bg-bg">
      <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} title={artist.name} />
      <div className="flex items-center gap-5 pt-5 px-6 pb-4 bg-surface">
        <Cover
          defaultSrc={require('../imgs/ic-artist-default.svg')}
          src={artist.cover ? `/file/artist_cover/${encodeURIComponent(artist.cover)}` : ''}
          disablePreview={true}
          className="w-[104px] h-[104px] rounded-full object-cover shrink-0 bg-surface-elevated border-2 border-border shadow-[var(--shadow-sm)]"
        />
        <div className="flex-1 min-w-0">
          <p className="text-[22px] font-bold text-text mb-1.5 overflow-hidden text-ellipsis whitespace-nowrap">{artist.name}</p>
          <p className="text-[13px] text-text-secondary mb-3">
            {songs.length} 首歌曲 · {albums.length} 张专辑
            {appearedSongs.length > 0 ? ` · ${appearedSongs.length} 首合唱/合辑` : ''}
            {artist.aliases && artist.aliases.length > 0 ? ` · 别名：${artist.aliases.join(' / ')}` : ''}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              className="py-[7px] px-4 rounded-[var(--radius-pill)] border-none bg-accent text-white text-[13px] font-medium cursor-pointer transition-opacity duration-150 ease-[ease] hover:opacity-90"
              onClick={handlePlayAll}
            >
              播放全部
            </button>
            <button
              className="py-1.5 px-[14px] rounded-[var(--radius-pill)] border border-border bg-surface-elevated text-text text-[13px] font-medium cursor-pointer transition-colors duration-150 ease-[ease] hover:border-accent hover:text-accent"
              onClick={handleRefreshCover}
              disabled={refreshingCover}
            >
              {refreshingCover ? '刮削中...' : '刷新在线头像'}
            </button>
            <button
              className="py-1.5 px-[14px] rounded-[var(--radius-pill)] border border-border bg-surface-elevated text-text text-[13px] font-medium cursor-pointer transition-colors duration-150 ease-[ease] hover:border-accent hover:text-accent"
              onClick={handleMerge}
              disabled={merging}
            >
              {merging ? '合并中...' : '合并歌手'}
            </button>
          </div>
        </div>
      </div>

      <div className="flex gap-5 px-6 bg-surface border-b border-border">
        <span className={tabCls(tab === 'songs')} onClick={() => setTab('songs')}>
          全部歌曲 ({songs.length})
        </span>
        <span className={tabCls(tab === 'albums')} onClick={() => setTab('albums')}>
          专辑 ({albums.length})
        </span>
        {appearedSongs.length > 0 ? (
          <span className={tabCls(tab === 'appeared')} onClick={() => setTab('appeared')}>
            参与/合唱 ({appearedSongs.length})
          </span>
        ) : null}
      </div>

      {tab === 'albums' ? (
        albums.length > 0 ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(140px,1fr))] gap-[14px] pt-4 px-5 pb-10 overflow-auto flex-1">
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
        ) : (
          <div className="text-center py-12 px-4 text-text-muted text-sm">暂无主唱专辑（可查看全部歌曲或参与合唱）</div>
        )
      ) : (
        <Songlist
          list={tab === 'appeared' ? appearedSongs : songs}
          hasMore={false}
          showLoading={false}
          onItemClick={(_music, i) => handleItemClick(tab === 'appeared' ? appearedSongs : songs, i)}
          showAlbum={true}
          showTrackNumber={false}
        />
      )}
    </div>
  )
}

export default ArtistDetail
