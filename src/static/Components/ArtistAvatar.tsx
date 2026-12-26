import * as React from 'react'
import cls from 'classnames'
import Cover from './Cover'
import {
  getArtistAvatarColor,
  getArtistMonogram,
  type WebArtistItem,
} from '../utils/artistHelpers'

interface ArtistAvatarProps {
  artist: Pick<WebArtistItem, 'name' | 'cover' | 'fallbackAlbumId'>;
  className?: string;
  monogramTextClass?: string;
  previewable?: boolean;
}

const ArtistAvatar = ({
  artist,
  className = 'w-12 h-12',
  monogramTextClass = 'text-base',
  previewable = false,
}: ArtistAvatarProps) => {
  const src = artist.cover
    ? `/file/artist_cover/${encodeURIComponent(artist.cover)}`
    : artist.fallbackAlbumId
      ? `/file/album_cover/${encodeURIComponent(artist.fallbackAlbumId)}`
      : ''

  if (src) {
    return (
      <Cover
        src={src}
        defaultSrc={require('../imgs/ic-artist-default.svg')}
        disablePreview={!previewable}
        className={cls(
          'rounded-full object-cover shrink-0 bg-surface-elevated border border-border',
          previewable ? 'cursor-zoom-in' : '',
          className,
        )}
      />
    )
  }

  return (
    <div
      className={cls(
        'rounded-full shrink-0 flex items-center justify-center text-white font-bold select-none',
        className,
      )}
      style={{ backgroundColor: getArtistAvatarColor(artist.name) }}
    >
      <span className={monogramTextClass}>{getArtistMonogram(artist.name)}</span>
    </div>
  )
}

export default ArtistAvatar
