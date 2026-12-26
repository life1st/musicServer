import { useState, useEffect, useCallback, useRef } from 'react'
import { PrimitiveAtom, useAtomValue, useSetAtom } from 'jotai'

export interface listState<T> {
  list: T[];
  curPage: number | null;
  loadedPages: number[];
  hasMore: boolean;
}

const resolveNextLoadedPages = (loadedPages: number[], page: number): number[] => {
  if (page === 0) return [0]
  if (loadedPages.includes(page)) return loadedPages
  return loadedPages.concat(page)
}

export const useLoadmore = <T>({
  fetchData,
  listState,
}: {
  fetchData: (page: number, limit?: number) => Promise<any>;
  listState: PrimitiveAtom<listState<T>>;
}, dep?: string): {
  loadNextPage: (n?: number, config?: { deps?: Array<string | undefined> }) => Promise<boolean>;
  curPage: number | null;
  list: T[];
  hasMore: boolean;
  loading: boolean;
} => {
  const { list, curPage, loadedPages, hasMore } = useAtomValue(listState)
  const setListState = useSetAtom(listState)
  const [loading, setLoading] = useState(false)
  const loadDepsRef = useRef<Array<string | undefined>>([''])
  const reqIdRef = useRef(0)
  const loadingRef = useRef(false)
  const loadedPagesRef = useRef<number[]>(loadedPages)
  const curPageRef = useRef<number | null>(curPage)

  useEffect(() => {
    loadedPagesRef.current = loadedPages
    curPageRef.current = curPage
  }, [loadedPages, curPage])

  const loadNextPage = useCallback(async (
    page = typeof curPageRef.current === 'number' ? curPageRef.current + 1 : 0,
    config?: { deps?: Array<string | undefined> },
  ): Promise<boolean> => {
    const { deps = [] } = config || {}
    const prevDeps = loadDepsRef.current
    const isDepsChange = deps.length !== prevDeps.length || deps.some((s, i) => s !== prevDeps[i])

    if (!isDepsChange) {
      if (loadingRef.current) {
        return true
      }
      if (loadedPagesRef.current.includes(page)) {
        return false
      }
    } else {
      loadDepsRef.current = deps
    }

    const reqId = ++reqIdRef.current
    loadingRef.current = true
    setLoading(true)

    try {
      const resp = await fetchData(page)
      if (reqId !== reqIdRef.current) {
        return false
      }
      const { status, data } = resp || {}
      if (status === 200 && Array.isArray(data)) {
        setListState(prev => {
          const nextLoadedPages = resolveNextLoadedPages(prev.loadedPages, page)
          const nextList = page === 0 ? data : prev.list.concat(data)
          return {
            list: nextList,
            loadedPages: nextLoadedPages,
            curPage: page,
            hasMore: data.length > 0,
          }
        })
        return data.length > 0
      }
      if (page === 0) {
        setListState({
          list: [],
          loadedPages: [],
          curPage: null,
          hasMore: false,
        })
      }
      return false
    } catch (err) {
      if (reqId === reqIdRef.current) {
        console.warn('[useLoadmore] failed to fetch page:', page, err)
      }
      return false
    } finally {
      if (reqId === reqIdRef.current) {
        loadingRef.current = false
        setLoading(false)
      }
    }
  }, [fetchData, setListState])

  useEffect(() => {
    void loadNextPage(0, { deps: [dep] })
  }, [fetchData, dep, loadNextPage])

  return {
    loadNextPage,
    curPage,
    list,
    hasMore,
    loading,
  }
}
