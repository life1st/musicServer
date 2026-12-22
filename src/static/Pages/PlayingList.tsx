import * as React from 'react'
import { useAtom, useAtomValue, useSetAtom } from 'jotai'
import { infinitePlayAtom, playingState } from '../model/playing'
import Songlist from '../Components/Songlist'
import Navibar from '../Components/Navibar'
import { Music } from '../../types/Music'

const { Fragment } = React

const PlayingList = () => {
    const { list } = useAtomValue(playingState)
    const setPlayingState = useSetAtom(playingState)
    const [infinitePlay, setInfinitePlay] = useAtom(infinitePlayAtom)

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
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 16px',
                    borderBottom: '1px solid rgba(255, 255, 255, 0.08)',
                    fontSize: 13,
                }}
            >
                <span style={{ opacity: 0.72 }}>当前队列（{list.length} 首）</span>
                <button
                    type="button"
                    onClick={() => setInfinitePlay(!infinitePlay)}
                    style={{
                        border: '1px solid rgba(255, 255, 255, 0.22)',
                        borderRadius: 999,
                        padding: '4px 12px',
                        fontSize: 12,
                        cursor: 'pointer',
                        background: infinitePlay ? 'var(--theme-accent, #1db954)' : 'transparent',
                        color: infinitePlay ? '#fff' : 'inherit',
                        transition: 'all 0.15s ease',
                    }}
                    title="队列快播完时自动追加相似风格歌曲"
                >
                    {infinitePlay ? '无限续播：开' : '无限续播：关'}
                </button>
            </div>
            <Songlist
                list={list}
                deleteSuccess={handleDeleted}
                onItemClick={handleItemClick}
            />
        </Fragment>
    )
}

export default PlayingList
