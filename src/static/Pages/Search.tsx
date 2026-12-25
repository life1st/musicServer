import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { playingState } from '../model/playing'
import { searchPageState, searchListState } from '../model/search'
import { settingModalOpenAtom } from '../model/settings'
import { searchMusic } from '../API'
import { SearchInput } from '../Components/SearchInput'
import Songlist from '../Components/Songlist'
import { useLoadmore } from '../hooks/useLoadmore'
import { Svg } from '../Components/Svg'

const { useCallback } = React

const Search = () => {
  const {
    scrollTop: memScrollTop,
    searchText,
  } = useAtomValue(searchPageState)
  const setSearchState = useSetAtom(searchPageState)
  const setSearchListState = useSetAtom(searchListState)
  const setPlaying = useSetAtom(playingState)
  const setSettingModalOpen = useSetAtom(settingModalOpenAtom)

  const fetchData = useCallback((pageNum) => {
    if (searchText) {
      return searchMusic(searchText, pageNum)
    } else {
      return Promise.resolve([])
    }
  }, [searchText])
  const { list, loading, hasMore, curPage, loadNextPage } = useLoadmore({
    fetchData, listState: searchListState
  }, searchText)

  const handleItemClick = (music, i) => {
    setPlaying(_ => ({
      list,
      curIndex: i,
    }))
  }

  const handleSearch = async (val) => {
    setSearchState(state => ({
      ...state,
      searchText: val
    }))
  }
  const handleClearSearch = () => {
    handleSearch('')
  }

  const handleLoadMore = () => {
    if (hasMore && !loading && searchText) {
      loadNextPage((curPage || 0) + 1, { deps: [searchText] })
    }
  }
  const handleScroll = (scrollTop) => {
    setSearchState(state => ({...state, scrollTop}))
  }
  const handleDeleted = (music) => {
    setSearchListState(_ => ({
      ..._,
      list: _.list.filter(m => m.id !== music.id),
    }))
  }
  const handleOpenSettings = () => {
    setSettingModalOpen(true)
  }

  return (
    <div className="flex-1 min-h-0 overflow-hidden flex flex-col bg-bg">
      <SearchInput
        initText={searchText}
        placeholder="搜索歌曲、歌手..."
        onSearch={handleSearch}
        onClear={handleClearSearch}
        rightNode={(
          <Svg
            src={require('../imgs/ic-menu.svg')}
            className="w-9 h-9 p-2 box-border rounded-full text-text-secondary cursor-pointer shrink-0 transition-colors duration-150 ease-[ease] hover:bg-surface-elevated hover:text-text"
            onClick={handleOpenSettings}
          />
        )}
      />
      <Songlist
        className="mt-1"
        onItemClick={handleItemClick}
        deleteSuccess={handleDeleted}
        onReachEnd={handleLoadMore}
        onScroll={handleScroll}
        list={list}
        hasMore={hasMore}
        initScrollTop={memScrollTop}
        showLoading={Boolean(hasMore && searchText)}
      />
    </div>
  )
}

export default Search
