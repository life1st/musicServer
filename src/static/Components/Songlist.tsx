import * as React from 'react'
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
  const icOpClass = 'w-8 h-8 flex-[0_0_32px] p-1.5 box-border rounded-full text-text-secondary transition-colors duration-150 ease-in-out'

  return (
    <li
      onClick={() => onItemClick(music, indexInList)}
      className={cls(
        'group flex justify-start items-center relative py-[11px] pl-4 pr-3 cursor-pointer border-b border-border transition-colors duration-150 ease-in-out',
        isPlaying ? 'bg-accent-soft hover:bg-accent-soft' : 'hover:bg-surface-elevated',
      )}
      title={`${music.title} - ${desc}`}
    >
      {showTrackNumber ? (
        <p
          className={cls(
            'w-7 mr-2 text-center text-[13px] tabular-nums shrink-0',
            isPlaying ? 'text-accent font-semibold' : 'text-text-muted',
          )}
        >
          {trackIndex}
        </p>
      ) : null}
      <div className="flex-1 min-w-0 overflow-hidden flex flex-col gap-[3px]">
        <p
          className={cls(
            'text-[15px] leading-[1.35] mr-[10px] truncate',
            isPlaying ? 'text-accent font-semibold' : 'text-text font-medium',
          )}
          title={music.title}
        >
          {music.title}
        </p>
        <p className="text-xs leading-[1.3] text-text-secondary truncate">{desc}</p>
      </div>
      <div className="ml-auto mr-1 hidden group-hover:inline-flex items-center gap-1">
        <Svg
          src={icDelete}
          className={cls(icOpClass, 'hover:bg-danger-soft hover:text-danger')}
          onClick={(e) => onDelete(e, music, indexInList)}
        />
        <Svg
          src={icEdit}
          className={cls(icOpClass, 'hover:bg-accent-soft hover:text-accent')}
          onClick={(e) => onEdit(e, music, indexInList)}
        />
        <Svg
          src={icListAdd}
          className={cls(icOpClass, 'hover:bg-accent-soft hover:text-accent')}
          onClick={(e) => onAddList(e, music)}
        />
      </div>
      {isPlaying ? (
        <Svg
          src={icCd}
          className="w-[18px] h-[18px] flex-[0_0_18px] mr-1.5 text-accent animate-[spin_3s_linear_infinite] group-hover:hidden"
        />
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
      className={cls(
        'flex flex-col justify-start flex-auto min-h-0 overflow-y-auto [-webkit-overflow-scrolling:touch]',
        className,
      )}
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
      {list.length ? <p className="pt-[10px] px-4 pb-4 text-xs text-text-muted text-center">Songs: {list.length}</p> : null}
    </Scroller>
  )
}

export default Songlist
