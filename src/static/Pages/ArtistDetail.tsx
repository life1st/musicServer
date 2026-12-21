import * as React from 'react'
import * as style from './styles/ArtistDetail.module.less'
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
        toast({ text: `已将「${detail.artist.name}」合并到「${resp.data.target.name}」` })
        naviTo(ROUTES.ARTIST_DETAIL.replace(':artistId', encodeURIComponent(resp.data.target.artistId)), { replace: true })
      } else {
        toast({ text: resp.data?.error || '合并失败，请确认目标歌手名称存在' })
      }
    } catch (err: any) {
      toast({ text: err?.response?.data?.error || '合并失败' })
    } finally {
      setMerging(false)
    }
  }

  const handleItemClick = (list: Music[], idx: number) => {
    setPlaying({ list, curIndex: idx })
  }

  if (loading) {
    return (
      <div className={style.container}>
        <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} />
        <EndFix showLoading={true} hasMore={true} />
      </div>
    )
  }

  if (!detail) {
    return (
      <div className={style.container}>
        <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} />
        <div className={style.empty}>未找到该歌手</div>
      </div>
    )
  }

  const { artist, albums, songs, appearedSongs } = detail

  return (
    <div className={style.container}>
      <Navibar onBack={() => naviTo(ROUTES.ARTISTS)} title={artist.name} />
      <div className={style.hero}>
        <Cover
          defaultSrc={require('../imgs/ic-artist-default.svg')}
          src={artist.cover ? `/file/artist_cover/${encodeURIComponent(artist.cover)}` : ''}
          disablePreview={true}
          className={style.avatar}
        />
        <div className={style.info}>
          <p className={style.name}>{artist.name}</p>
          <p className={style.meta}>
            {songs.length} 首歌曲 · {albums.length} 张专辑
            {appearedSongs.length > 0 ? ` · ${appearedSongs.length} 首合唱/合辑` : ''}
            {artist.aliases && artist.aliases.length > 0 ? ` · 别名：${artist.aliases.join(' / ')}` : ''}
          </p>
          <div className={style.actions}>
            <button className={style.btnPrimary} onClick={handlePlayAll}>播放全部</button>
            <button className={style.btnSecondary} onClick={handleRefreshCover} disabled={refreshingCover}>
              {refreshingCover ? '刮削中...' : '刷新在线头像'}
            </button>
            <button className={style.btnSecondary} onClick={handleMerge} disabled={merging}>
              {merging ? '合并中...' : '合并歌手'}
            </button>
          </div>
        </div>
      </div>

      <div className={style.tabs}>
        <span className={`${style.tab} ${tab === 'songs' ? style.tabActive : ''}`} onClick={() => setTab('songs')}>
          全部歌曲 ({songs.length})
        </span>
        <span className={`${style.tab} ${tab === 'albums' ? style.tabActive : ''}`} onClick={() => setTab('albums')}>
          专辑 ({albums.length})
        </span>
        {appearedSongs.length > 0 ? (
          <span className={`${style.tab} ${tab === 'appeared' ? style.tabActive : ''}`} onClick={() => setTab('appeared')}>
            参与/合唱 ({appearedSongs.length})
          </span>
        ) : null}
      </div>

      {tab === 'albums' ? (
        albums.length > 0 ? (
          <div className={style.albumsGrid}>
            {albums.map(alb => (
              <div
                key={alb.albumId}
                className={style.albumCard}
                onClick={() => naviTo(ROUTES.ALBUM_DETAIL.replace(':albumId', alb.albumId))}
              >
                <Cover
                  src={`/file/album_cover/${alb.albumId}`}
                  disablePreview={true}
                  className={style.albumCover}
                />
                <p className={style.albumName}>{alb.name}</p>
                {alb.year ? <p className={style.albumYear}>{alb.year}</p> : null}
              </div>
            ))}
          </div>
        ) : (
          <div className={style.empty}>暂无主唱专辑（可查看全部歌曲或参与合唱）</div>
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
