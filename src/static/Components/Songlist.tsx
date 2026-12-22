import * as React from 'react'
import * as style from './styles/Songlist.module.less'
import { useNavigate } from 'react-router-dom'
import { ROUTES } from '../consts'
import { musicState, playingState } from '../model/playing'
import { useAtomValue, useSetAtom } from 'jotai'
import { useMemoizedFn } from 'ahooks'
import cls from 'classnames'
import { Music } from '../../types/Music'
import { RESP_STATE } from '../../shareCommon/consts'
import { deleteMusic } from '../API'
import { Scroller } from './Scroller'
import { Svg } from './Svg'
import { parseTrackNumber } from '../utils/music'

const { useMemo, memo } = React

const icDelete = require('../imgs/ic-delete.svg')
const icEdit = require('../imgs/ic-edit.svg')
const icListAdd = require('../imgs/ic-list-add.svg')
const icCd = require('../imgs/ic-cd.svg')

interface ItemProps {
  isPlaying: boolean;
  music: Music;
  indexInList: number;
  showAlbum?: boolean;
  showTrackNumber?: boolean;
  onItemClick: (music: Music, index: number) => void;
  onDelete: (e: React.MouseEvent, music: Music, index: number) => void;
  onEdit: (e: React.MouseEvent, music: Music, index: number) => void;
  onAddList: (e: React.MouseEvent, music: Music) => void;
}

const SongItem = memo((props: ItemProps) => {
  const { music, indexInList, isPlaying, showAlbum = true, showTrackNumber } = props
  const { onItemClick, onDelete, onEdit, onAddList } = props

  const desc = useMemo(() => {
    const { artist, album } = music
    if (artist && album && showAlbum) {
      return `${artist} - ${album}`
    }
    return artist || '未知歌手'
  }, [music, showAlbum])

  const trackIndex = parseTrackNumber(music.trackNumber)

  return (
    <li
      onClick={() => onItemClick(music, indexInList)}
      className={cls(style.songItem, isPlaying && style.songItemActive)}
      title={`${music.title} - ${desc}`}
    >
      {showTrackNumber ? <p className={cls(style.index, isPlaying && style.activeText)}>{trackIndex}</p> : null}
      <div className={style.content}>
        <p className={cls(style.name, isPlaying && style.activeText)} title={music.title}>{music.title}</p>
        <p className={style.desc}>{desc}</p>
      </div>
      <div className={style.opreation}>
        <Svg src={icDelete} className={style.icDelete} onClick={(e) => onDelete(e, music, indexInList)} />
        <Svg src={icEdit} className={style.icEdit} onClick={(e) => onEdit(e, music, indexInList)} />
        <Svg src={icListAdd} className={style.icAddList} onClick={(e) => onAddList(e, music)} />
      </div>
      {isPlaying ? (
        <Svg src={icCd} className={style.icPlaying} />
      ) : null}
    </li>
  )
})

interface ISonglist {
  onItemClick: (m: Music, n: number) => void;
  onReachEnd?: () => void;
  onScroll?: (scrollTop: number) => void;
  deleteSuccess?: (m: Music, s: RESP_STATE) => void;
  list: Music[];
  hasMore?: boolean;
  showLoading?: boolean;
  initScrollTop?: number;
  className?: string;
  showAlbum?: boolean;
  startNode?: React.ReactNode;
  showTrackNumber?: boolean;
}

const Songlist = (props: ISonglist) => {
  const {
    list, hasMore, initScrollTop, showLoading, className, showAlbum, showTrackNumber,
    onItemClick, onReachEnd, onScroll, deleteSuccess,
  } = props
  const { music: curPlaying } = useAtomValue(musicState)
  const setPlayingList = useSetAtom(playingState)
  const naviTo = useNavigate()

  const handleItemClick = useMemoizedFn((item: Music, i: number) => {
    onItemClick?.(item, i)
  })

  const handleItemDelete = useMemoizedFn(async (e: React.MouseEvent, item: Music, _i: number) => {
    e.stopPropagation()
    const ensure = confirm(`确定删除${item.title}吗？`)
    if (ensure) {
      const { status, data } = await deleteMusic(item.id)
      if (status === 200) {
        deleteSuccess?.(item, data?.status)
      }
    }
  })

  const handleItemEdit = useMemoizedFn((e: React.MouseEvent, item: Music, _i: number) => {
    e.stopPropagation()
    naviTo(ROUTES.MUSIC_EDITOR.replace(':id', item.id))
  })

  const handleAddItemToList = useMemoizedFn((e: React.MouseEvent, item: Music) => {
    e.stopPropagation()
    setPlayingList(prev => {
      if (prev.list.some(music => music.id === item.id)) {
        return prev
      }
      return {
        ...prev,
        list: prev.list.concat(item),
      }
    })
  })

  return (
    <Scroller
      onScroll={onScroll}
      onReachEnd={onReachEnd}
      hasMore={hasMore}
      showLoading={showLoading}
      initScrollTop={initScrollTop}
      className={cls(style.container, className)}
    >
      {props.startNode}
      {list.map((item, i) => (
        <SongItem
          key={item.id}
          music={item}
          indexInList={i}
          isPlaying={curPlaying?.id === item.id}
          onItemClick={handleItemClick}
          onDelete={handleItemDelete}
          onEdit={handleItemEdit}
          onAddList={handleAddItemToList}
          showAlbum={showAlbum}
          showTrackNumber={showTrackNumber}
        />
      ))}
      {list.length ? <p className={style.endCount}>Songs: {list.length}</p> : null}
    </Scroller>
  )
}

export default Songlist
