import * as React from 'react'
import cls from 'classnames'
import { ROUTES } from '../../consts'
import { useNavigate } from 'react-router-dom'
import { Music } from '../../../types/Music'

const partDescCls =
  'mx-1 text-text-secondary cursor-pointer transition-colors duration-150 ease-[ease] hover:text-accent'

const PlayerInfo = (props: (Music & { compact?: boolean }) | null) => {
  const naviTo = useNavigate()

  if (!props) {
    return (
      <p className="text-[21px] leading-[1.35] w-[88%] font-bold text-text text-center whitespace-nowrap overflow-hidden text-ellipsis">
        No Playing
      </p>
    )
  }

  const { artist, album, albumId, compact } = props
  const desc = artist && album ? `${artist} - ${album}` : artist || album || ''
  const jumpToArtist = () => {
    naviTo(ROUTES.ALBUMS, {
      state: { q: artist },
    })
  }
  const jumpToAlbum = () => {
    if (!albumId) {
      return
    }
    naviTo(ROUTES.ALBUM_DETAIL.replace(':albumId', albumId))
  }
  return (
    <div
      title={desc}
      className={cls(
        'leading-[1.4] text-text-secondary whitespace-nowrap overflow-hidden text-ellipsis text-center',
        compact ? 'w-full text-[13px]' : 'w-[86%] text-sm'
      )}
    >
      {artist ? (
        <a onClick={jumpToArtist} className={partDescCls}>
          {artist}
        </a>
      ) : null}
      {artist && album ? '-' : null}
      {album ? (
        <a onClick={jumpToAlbum} className={partDescCls}>
          {album}
        </a>
      ) : null}
    </div>
  )
}

export default PlayerInfo
