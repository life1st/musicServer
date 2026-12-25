import * as React from 'react'
import cls from 'classnames'
import { useAtomValue } from 'jotai'
import { Svg } from './Svg'
import { useNavigate, useMatch } from 'react-router-dom'
import { albumDetailState } from '../model/albumDetail'
import { ROUTES } from '../consts'

const { useMemo, useRef } = React

const MenuBar = () => {
  const navigator = useNavigate()
  const albumDetail = useAtomValue(albumDetailState)

  const matchLibrary = useMatch(ROUTES.LIBRARY)
  const matchAlbumDetail = useMatch(ROUTES.ALBUM_DETAIL)
  const matchAlbums = useMatch(ROUTES.ALBUMS)
  const matchSearch = useMatch(ROUTES.SEARCH)
  const matchPlaying = useMatch(ROUTES.PLAYING)

  const params = useMemo(() => {
    return matchAlbumDetail ? { replace: true } : {}
  }, [matchAlbumDetail])

  const menus = [
    {
      key: 'library',
      title: '曲库',
      icon: require('../imgs/ic-library.svg'),
      active: Boolean(matchLibrary),
      onClick: () => { navigator(ROUTES.LIBRARY, params) }
    },
    {
      key: 'albums',
      title: '专辑',
      icon: require('../imgs/ic-album.svg'),
      active: Boolean(matchAlbums || matchAlbumDetail),
      onClick: () => {
        if (albumDetail?.albumId && !matchAlbumDetail && !matchAlbums) {
          navigator(ROUTES.ALBUM_DETAIL.replace(':albumId', albumDetail.albumId), params)
        } else if (!matchAlbums) {
          navigator(ROUTES.ALBUMS, params)
        }
      }
    },
    {
      key: 'search',
      title: '搜索',
      icon: require('../imgs/ic-search.svg'),
      active: Boolean(matchSearch),
      onClick: () => { navigator(ROUTES.SEARCH, params) }
    },
  ]

  const menubarRef = useRef<HTMLDivElement>(null)
  const TRANS_TIME = 180
  return (
    <div
      className={cls(
        'flex items-center justify-center w-full min-h-[58px] px-2 pt-1 pb-[max(6px,env(safe-area-inset-bottom))] box-border bg-surface border-t border-border shrink-0',
        matchPlaying && 'absolute translate-y-full opacity-0 pointer-events-none',
      )}
      ref={menubarRef}
      style={{ transition: `all ${TRANS_TIME}ms` }}
    >
      <div className="w-full max-w-[560px] flex items-center justify-around gap-1">
        {menus.map(menu => (
          <button
            type="button"
            key={menu.key}
            className={cls(
              'flex-1 flex flex-col items-center justify-center gap-[3px] border-0 bg-transparent rounded-[var(--radius-sm)] py-[5px] px-2 transition-colors duration-150 ease-in-out cursor-pointer',
              menu.active
                ? 'text-accent hover:bg-accent-soft hover:text-accent'
                : 'text-text-muted hover:bg-surface-elevated hover:text-text-secondary',
            )}
            onClick={menu.onClick}
          >
            <Svg src={menu.icon} className="w-[21px] h-[21px]" />
            <span className="text-[11px] font-medium leading-[1.2]">{menu.title}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export default MenuBar
