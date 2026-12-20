import * as React from 'react'
import * as style from './styles/PlaylistDetail.module.less'
import dayJs from 'dayjs'
import { useParams, useNavigate } from 'react-router-dom'
import { useSetRecoilState } from 'recoil'
import { playingState } from '../model/playing'
import { getPlaylist, deletePlaylist } from '../API/playlistApi'
import { Playlist as IPlaylist } from '../../types/Playlist'
import { EndFix } from '../Components/Scroller'
import Songlist from '../Components/Songlist'
import Navibar  from '../Components/Navibar'
import Cover from '../Components/Cover'
import { Svg } from '../Components/Svg'
import relativeTime from 'dayjs/plugin/relativeTime'
dayJs.extend(relativeTime)

const { useEffect, useState } = React

const Playlist = (props) => {
    const { id } = useParams()
    const [ playlist, setPlaylist ] = useState<IPlaylist | null>(null)
    const setPlaying = useSetRecoilState(playingState)
    const naviTo = useNavigate()
    const fetchData = async () => {
        if (!id) return
        try {
            const { status, data } = await getPlaylist(id)
            if (status === 200 && data && typeof data === 'object') {
                setPlaylist(data)
            }
        } catch (err) {
            console.warn('[PlaylistDetail] failed to load playlist:', err)
        }
    }
    const handleItemClick = (_music, i: number) => {
        const list = playlist?.songs || []
        if (list.length === 0) return
        setPlaying({
            list,
            curIndex: i,
        })
    }
    const handleDel = async () => {
        const { status, data } = await deletePlaylist(playlist?.id)
        if (status === 200 && data.isDelete) {
            alert('delete success')
            naviTo(-1)
        }
    }

    useEffect(() => {
        fetchData()
    }, [id])
    
    
    return (
        <div>
            <Navibar />
            { playlist ? (
                <Songlist
                    startNode={(
                        <div className={style.infoContainer}>
                            <Cover src={playlist.coverId ? `/file/album_cover/${playlist.coverId}` : ''} className={style.cover} />
                            <div className={style.content}>
                                <div className={style.title}>{playlist.title}</div>
                                <div className={style.time}>{dayJs(playlist.updateTime).fromNow()}</div>
                                <div className={style.oprations}>
                                    <Svg
                                        src={require('../imgs/ic-delete.svg')}
                                        className={style.delete}
                                        onClick={handleDel}
                                    />
                                </div>
                            </div>
                        </div>
                    )}
                    list={playlist.songs || []}
                    onItemClick={(item, i) => { handleItemClick(item, i) }}
                />
            ) : (
                <EndFix showLoading={true} hasMore={true} />
            )}
        </div>
    )
}

export default Playlist
