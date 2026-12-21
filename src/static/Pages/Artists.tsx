import * as React from 'react'
import * as style from './styles/Artists.module.less'
import axios from 'axios'
import { useNavigate } from 'react-router-dom'
import { useSetAtom } from 'jotai'
import Cover from '../Components/Cover'
import { Scroller } from '../Components/Scroller'
import { ROUTES } from '../consts'
import Navibar from '../Components/Navibar'
import { artistState } from '../model/artistEditor'
import { useCalColumn } from '../hooks/useCalColumn'
import { toast } from '../Components/ModalBox/Toast'

const { useState, useEffect, useRef, useCallback } = React

type SortMode = 'pinyin' | 'songCount' | 'albumCount'

interface ArtistItem {
  artistId?: string;
  name: string;
  pinyin?: string;
  cover?: string;
  songCount?: number;
  albumCount?: number;
  isAlbumArtist?: boolean;
}

const Artists = () => {
  const naviTo = useNavigate()
  const setArtistState = useSetAtom(artistState)
  const [artists, setArtists] = useState<ArtistItem[]>([])
  const [sortBy, setSortBy] = useState<SortMode>('pinyin')
  const [albumArtistsOnly, setAlbumArtistsOnly] = useState(false)
  const [query, setQuery] = useState('')
  const [scanning, setScanning] = useState(false)

  const containerRef = useRef<HTMLElement>(null)
  const BASE_WIDTH = 140
  const MIN_COLUMN = 3
  const { columnWidth, isDomReady } = useCalColumn({
    baseWidth: BASE_WIDTH,
    minColumn: MIN_COLUMN,
    containerRef
  })

  const fetchArtists = useCallback(() => {
    const params = new URLSearchParams()
    params.set('sortBy', sortBy)
    if (albumArtistsOnly) params.set('albumArtistsOnly', '1')
    if (query.trim()) params.set('q', query.trim())
    axios.get(`/api/artists?${params.toString()}`).then(resp => {
      if (resp.status === 200 && Array.isArray(resp.data)) {
        setArtists(resp.data)
      }
    })
  }, [sortBy, albumArtistsOnly, query])

  useEffect(() => {
    fetchArtists()
  }, [fetchArtists])

  const handleOpenArtist = (artist: ArtistItem) => {
    const id = artist.artistId || encodeURIComponent(artist.name)
    naviTo(ROUTES.ARTIST_DETAIL.replace(':artistId', encodeURIComponent(id)))
  }

  const handleDelete = (e: React.MouseEvent, name: string) => {
    e.stopPropagation()
    const isConfirm = confirm(`删除${name}?`)
    if (isConfirm) {
      axios.delete(`/api/artist/${encodeURIComponent(name)}`).then(() => {
        fetchArtists()
      })
    }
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

  const handleScan = async () => {
    if (scanning) return
    setScanning(true)
    try {
      const resp = await axios.post('/api/artists/scan')
      const total = resp.data?.total ?? 0
      const queued = resp.data?.queuedCovers ?? 0
      toast({ text: `歌手重建完成（${total} 位，后台刮削 ${queued} 个头像）` })
      fetchArtists()
    } catch {
      toast({ text: '歌手扫描失败' })
    } finally {
      setScanning(false)
    }
  }

  return (
    <>
      <Navibar rightNode={(
        <div className={style.navActions}>
          <p className={style.scanBtn} onClick={handleScan}>{scanning ? 'scanning...' : 'scan'}</p>
        </div>
      )} />
      <div className={style.toolbar}>
        <input
          className={style.searchInput}
          placeholder="筛选歌手..."
          value={query}
          onChange={e => setQuery(e.target.value)}
        />
        <span
          className={`${style.filterChip} ${sortBy === 'pinyin' ? style.filterChipActive : ''}`}
          onClick={() => setSortBy('pinyin')}
        >
          拼音
        </span>
        <span
          className={`${style.filterChip} ${sortBy === 'songCount' ? style.filterChipActive : ''}`}
          onClick={() => setSortBy('songCount')}
        >
          歌曲数
        </span>
        <span
          className={`${style.filterChip} ${sortBy === 'albumCount' ? style.filterChipActive : ''}`}
          onClick={() => setSortBy('albumCount')}
        >
          专辑数
        </span>
        <span
          className={`${style.filterChip} ${albumArtistsOnly ? style.filterChipActive : ''}`}
          onClick={() => setAlbumArtistsOnly(v => !v)}
        >
          仅专辑歌手
        </span>
      </div>
      <Scroller className={style.artistsList} ref={containerRef}>
        {isDomReady ? artists.map(artist => (
          <li
            style={{ width: columnWidth }}
            className={style.artistItem}
            onClick={() => handleOpenArtist(artist)}
            title={artist.name}
            key={artist.artistId || artist.name}
          >
            <div
              className={style.coverContainer}
              style={{
                width: columnWidth,
                height: columnWidth,
              }}
            >
              <Cover
                defaultSrc={require('../imgs/ic-artist-default.svg')}
                src={artist.cover ? `/file/artist_cover/${encodeURIComponent(artist.cover)}` : ''}
                disablePreview={true}
                className={style.artistCover}
              />
              <img
                src={require('../imgs/ic-delete.svg')}
                title="删除"
                className={style.artistDelete}
                onClick={e => handleDelete(e, artist.name)}
              />
              <img
                src={require('../imgs/ic-edit.svg')}
                title="编辑"
                className={style.artistEdit}
                onClick={e => handleEdit(e, artist.name)}
              />
            </div>
            <p className={style.artistName}>{artist.name}</p>
            {(typeof artist.songCount === 'number' || typeof artist.albumCount === 'number') ? (
              <p className={style.artistSub}>
                {artist.songCount ?? 0} 首{(artist.albumCount ?? 0) > 0 ? ` · ${artist.albumCount} 专` : ''}
              </p>
            ) : null}
          </li>
        )) : null}
      </Scroller>
    </>
  )
}

export default Artists
