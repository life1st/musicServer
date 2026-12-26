import * as React from 'react'
import dayJs from 'dayjs'
import { useNavigate } from 'react-router-dom'
import { ROUTES } from '../consts'
import { getPlaylists } from '../API/playlistApi'
import { handleCreate } from '../utils/playlistHelper'
import { useAtomValue, useSetAtom } from 'jotai'
import { playlistState } from '../model/playlist'
import { libraryRefreshKeyAtom } from '../model/settings'
import { Playlist as IPlaylist } from '../../types/Playlist'
import { Svg } from './Svg'
import Cover from './Cover'
import relativeTime from 'dayjs/plugin/relativeTime'
import {
    dedupePlaylistsFetch,
    isPlaylistsCacheFresh,
    markPlaylistsCacheFetched,
} from '../utils/libraryCache'
dayJs.extend(relativeTime)

const { useEffect } = React
const PlaylistItem = (props: IPlaylist & {
    onItemClick: (p: IPlaylist) => void;
}) => {
    const { onItemClick, ...playlist } = props
    const { title, updateTime, coverId } = playlist

    return (
        <div
            className="min-h-[52px] flex items-center justify-start flex-1 gap-[10px] text-text"
            onClick={() => {onItemClick(playlist)}}
        >
            <Cover
                src={coverId ? `/file/album_cover/${coverId}` : ''}
                className="w-[34px] h-[34px] rounded-[var(--radius-xs)] object-cover bg-surface-elevated border border-border shrink-0"
            />
            <div className="flex-1 min-w-0 leading-[1.4]">
                <p className="text-[15px] font-medium text-text">{title}</p>
                <p className="text-xs leading-[1.3] text-text-secondary">{dayJs(updateTime).fromNow()}</p>
            </div>
            <Svg src={require('../imgs/arrow-down.svg')} className="w-[18px] h-[18px] text-text-muted -rotate-90 shrink-0" />
        </div>
    )
}

const PlaylistEntry = (props) => {
    const { list: playlists } = useAtomValue(playlistState)
    const setPlaylists = useSetAtom(playlistState)
    const refreshKey = useAtomValue(libraryRefreshKeyAtom)
    useEffect(() => {
        if (isPlaylistsCacheFresh(refreshKey)) {
            return
        }
        let cancelled = false
        setPlaylists(prev => ({
            ...prev,
            loading: true,
        }))
        void dedupePlaylistsFetch(async () => {
            try {
                const { status, data } = await getPlaylists(0)
                if (status === 200 && Array.isArray(data)) {
                    markPlaylistsCacheFetched(refreshKey)
                    if (!cancelled) {
                        setPlaylists({
                            loading: false,
                            list: data,
                        })
                    }
                    return
                }
            } catch (err) {
                console.warn('[PlaylistEntry] failed to fetch playlists:', err)
            }
            if (!cancelled) {
                setPlaylists(prev => ({
                    ...prev,
                    loading: false,
                }))
            }
        })
        return () => {
            cancelled = true
        }
    }, [playlists.length, refreshKey, setPlaylists])
    const naviTo = useNavigate()

    const handleItemClick = (pl) => {
        naviTo(ROUTES.PLAYLIST.replace(':id', pl.id))
    }
    return (
        <div className="min-h-[52px] flex-[1_0_auto] px-4 flex items-center cursor-pointer transition-colors duration-150 ease-in-out hover:bg-surface-elevated">
            { playlists.length > 0 ? playlists.slice(0, 3).map(playlist => 
                <PlaylistItem key={playlist.id} {...playlist} onItemClick={handleItemClick} />
            ) : (
                <div className="h-[34px] leading-[34px] self-center text-sm font-medium text-accent" onClick={handleCreate} >
                    <p>create new playlist {'->'}</p>
                </div>
            ) }
        </div>
    )
}

export { PlaylistEntry, PlaylistItem }
