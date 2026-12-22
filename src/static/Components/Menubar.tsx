import * as React from 'react'
import * as style from './styles/Menubar.module.less'
import cls from 'classnames'
import { useAtomValue, useSetAtom } from 'jotai'
import { Svg } from './Svg'
import { useNavigate, useMatch } from 'react-router-dom'
import { albumDetailState } from '../model/albumDetail'
import { settingModalOpenAtom } from '../model/settings'
import { ROUTES } from '../consts'

const { useMemo, useRef } = React

const MenuBar = () => {
  const navigator = useNavigate()
  const albumDetail = useAtomValue(albumDetailState)
  const setSettingModalOpen = useSetAtom(settingModalOpenAtom)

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
    {
      key: 'settings',
      title: '设置',
      icon: require('../imgs/ic-menu.svg'),
      active: false,
      onClick: () => { setSettingModalOpen(true) }
    },
  ]

  const menubarRef = useRef<HTMLDivElement>(null)
  const TRANS_TIME = 180
  return (
    <div
      className={cls(style.container, matchPlaying ? style.hide : '')}
      ref={menubarRef}
      style={{ transition: `all ${TRANS_TIME}ms` }}
    >
      <div className={style.inner}>
        {menus.map(menu => (
          <button
            type="button"
            key={menu.key}
            className={cls(style.menuItem, menu.active && style.menuItemActive)}
            onClick={menu.onClick}
          >
            <Svg src={menu.icon} className={style.menuIcon} />
            <span className={style.menuText}>{menu.title}</span>
          </button>
        ))}
      </div>
    </div>
  )
}

export default MenuBar
