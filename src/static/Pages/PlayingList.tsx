import * as React from 'react'
import { useRecoilValue, useSetRecoilState } from 'recoil'
import { playingState } from '../model/playing'
import Songlist from '../Components/Songlist'
import Navibar from '../Components/Navibar'
import { Music } from '../../types/Music'

const { Fragment } = React

const PlayingList = () => {
    const { list } = useRecoilValue(playingState)
    const setPlayingState = useSetRecoilState(playingState)

    const handleItemClick = (_music: Music, i: number) => {
        setPlayingState(prev => ({
            ...prev,
            curIndex: i,
        }))
    }

    const handleDeleted = (music: Music) => {
        setPlayingState(prev => {
            const removedIdx = prev.list.findIndex(m => m.id === music.id)
            const nextList = prev.list.filter(m => m.id !== music.id)
            let nextIndex = prev.curIndex
            if (nextList.length === 0) {
                nextIndex = null
            } else if (nextIndex !== null && removedIdx !== -1) {
                if (removedIdx < nextIndex) {
                    nextIndex = nextIndex - 1
                } else if (removedIdx === nextIndex && nextIndex >= nextList.length) {
                    nextIndex = nextList.length - 1
                }
            }
            return {
                ...prev,
                list: nextList,
                curIndex: nextIndex,
            }
        })
    }

    return (
        <Fragment>
            <Navibar />
            <Songlist
                list={list}
                deleteSuccess={handleDeleted}
                onItemClick={handleItemClick}
            />
        </Fragment>
    )
}

export default PlayingList
