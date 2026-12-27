import * as React from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ROUTES } from '../consts'
import { useInViewport } from 'ahooks'
import { useAtomValue, useSetAtom } from 'jotai'
import { albumDetailState } from '../model/albumDetail'
import { playingState } from '../model/playing'
import { albumRefreshKeyAtom, libraryRefreshKeyAtom } from '../model/settings'
import { Album } from '../../types/Album'
import { buildAlbumCoverSrc, getAlbumDetail } from '../API'
import Navibar from '../Components/Navibar'
import Cover from '../Components/Cover'
import CoverPickerModal from '../Components/CoverPickerModal'
import Songlist from '../Components/Songlist'
import { EndFix } from '../Components/Scroller'
import { Svg } from '../Components/Svg'
import { parseTrackNumber } from '../utils/music'

const { Fragment, useEffect, useRef, useState } = React

const AlbumDetail = (props) => {
  const { albumId } = useParams()
  const albumDetail = useAtomValue(albumDetailState)
  const setAlbumDetail = useSetAtom(albumDetailState)
  const setPlaying = useSetAtom(playingState)
  const albumRefreshKey = useAtomValue(albumRefreshKeyAtom)
  const libraryRefreshKey = useAtomValue(libraryRefreshKeyAtom)
  const setAlbumRefreshKey = useSetAtom(albumRefreshKeyAtom)
  const [coverPickerOpen, setCoverPickerOpen] = useState(false)
  const naviTo = useNavigate()

  const handleBack = () => {
    naviTo(ROUTES.ALBUMS, { replace: true })
  }
  const handleMusicItemClick = (music, i) => {
    const list = albumDetail?.songs || []
    setPlaying(_ => ({
      list,
      curIndex: i,
    }))
  }
  const handleDeleted = (music, s) => {
    setAlbumDetail({
      ...albumDetail as Album,
      songs: albumDetail?.songs?.filter(m => m.id !== music.id) || []
    })
  }
  const handleEdit = () => {
    naviTo(ROUTES.ALBUM_EDITOR.replace(':id', albumDetail?.albumId))
  }
  useEffect(() => {
    if (!albumId) return
    let cancelled = false
    const fetchData = async () => {
      try {
        const { status, data } = await getAlbumDetail(albumId)
        if (cancelled) return
        if (status === 200 && data && typeof data === 'object') {
          const sortedSongs = Array.isArray(data.songs)
            ? [...data.songs].sort((a, b) => parseTrackNumber(a.trackNumber) - parseTrackNumber(b.trackNumber))
            : []
          setAlbumDetail({
            ...data,
            songs: sortedSongs,
          })
        }
      } catch {
        // ignore fetch failure
      }
    }
    void fetchData()
    return () => {
      cancelled = true
    }
  }, [albumId, albumRefreshKey, libraryRefreshKey, setAlbumDetail])

  const titleRef = useRef<HTMLParagraphElement>(null)
  const [ titleInView ] = useInViewport(titleRef)
  const jumpToArtist = () => {
    naviTo(ROUTES.ALBUMS, {
      state: {
        q: albumDetail?.artist
      }
    })
  }

  const hasCurData = albumDetail && albumDetail.albumId === albumId
  const hideTitleInNavi = titleInView === undefined || titleInView || !hasCurData
  return (
    <div className="text-sm overflow-hidden flex flex-col flex-1 min-h-0 bg-bg">
      <Navibar 
        onBack={handleBack} 
        className={hideTitleInNavi ? null : 'shadow-[var(--shadow-sm)]'} 
        title={hideTitleInNavi ? null : albumDetail?.name} 
      />
      {
        hasCurData ? (
          <Fragment>
            <Songlist
              startNode={(
                <div className="p-5 flex items-center gap-[18px] bg-surface border-b border-border">
                  <Cover
                    src={buildAlbumCoverSrc(albumDetail)}
                    className="w-[124px] h-[124px] rounded-[var(--radius-md)] shadow-[var(--shadow-md)] border border-border object-cover bg-surface-elevated shrink-0"
                  />
                  <div className="min-h-[124px] flex-1 min-w-0 flex flex-col">
                    <p
                      className="text-[19px] font-bold text-text leading-[1.35] mb-1.5 overflow-hidden text-ellipsis line-clamp-2"
                      ref={titleRef}
                    >
                      {albumDetail.name}
                    </p>
                    <p
                      className="text-sm font-medium text-accent cursor-pointer hover:opacity-85"
                      onClick={jumpToArtist}
                    >
                      {albumDetail.artist}
                    </p>
                    { albumDetail.year ? 
                        <p className="mt-2 text-xs text-text-muted">{albumDetail.year}</p> 
                    : null }
                    <div className="mt-auto pt-2 flex items-center gap-2">
                      <Svg
                        src={require('../imgs/ic-edit.svg')}
                        className="w-8 h-8 p-[7px] box-border rounded-full text-text-secondary cursor-pointer transition-colors duration-150 ease-[ease] hover:bg-surface-elevated hover:text-accent"
                        onClick={handleEdit}
                      />
                      <button
                        type="button"
                        onClick={() => setCoverPickerOpen(true)}
                        className="h-8 px-3 rounded-[var(--radius-pill)] border border-border bg-surface-elevated text-text text-xs font-medium cursor-pointer transition-colors hover:border-accent hover:text-accent"
                      >
                        更换封面
                      </button>
                    </div>
                  </div>
                </div>
              )}
              list={albumDetail.songs || []}
              hasMore={false}
              showLoading={false}
              onItemClick={handleMusicItemClick}
              deleteSuccess={handleDeleted}
              showAlbum={false}
              showTrackNumber={true}
            />
            <CoverPickerModal
              open={coverPickerOpen}
              mode="album"
              targetId={albumDetail.albumId}
              initialQuery={albumDetail.name}
              initialArtist={albumDetail.albumArtist || albumDetail.artist || ''}
              onClose={() => setCoverPickerOpen(false)}
              onApplied={(updated) => {
                if (updated) {
                  setAlbumDetail(prev => prev ? { ...prev, ...updated, songs: prev.songs } : prev)
                  setAlbumRefreshKey(k => k + 1)
                }
              }}
            />
          </Fragment>
        ) : (
          <div><EndFix showLoading={true} hasMore={true} /></div>
        )
      }
    </div>
  )
}

export default AlbumDetail
