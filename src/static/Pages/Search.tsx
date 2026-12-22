import * as React from 'react'
import * as style from './styles/Search.module.less'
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
    <div className={style.container}>
      <div className={style.inputContainer}>
        <SearchInput
          className={style.searchInput}
          initText={searchText}
          onSearch={handleSearch}
          onClear={handleClearSearch}
        />
        <Svg
          src={require('../imgs/ic-menu.svg')}
          className={style.icMenu}
          onClick={handleOpenSettings}
        />
      </div>
      <Songlist
        className={style.searchList}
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
