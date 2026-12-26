import * as React from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useSetAtom, useAtomValue } from 'jotai'
import { albumDetailState } from '../model/albumDetail'
import { albumRefreshKeyAtom } from '../model/settings'
import { getAlbumDetail, updateAlbumDetail } from '../API'
import Navibar from '../Components/Navibar'
import { Album } from '../../types/Album'

const { useEffect, useState } = React
const itemValueCls =
  'flex-1 min-w-0 h-9 px-2.5 box-border rounded-[var(--radius-sm)] border border-border bg-surface-elevated text-text text-sm outline-none transition-[border-color,box-shadow] duration-150 ease-[ease] focus:border-accent focus:shadow-[0_0_0_2px_var(--accent-soft)]'
const itemAreaValueCls =
  'flex-1 min-w-0 min-h-[4.5em] py-2 px-2.5 box-border rounded-[var(--radius-sm)] border border-border bg-surface-elevated text-text text-sm leading-[1.5] outline-none resize-y transition-[border-color,box-shadow] duration-150 ease-[ease] focus:border-accent focus:shadow-[0_0_0_2px_var(--accent-soft)]'

const EditorForAlbum = (props) => {
  const { id } = useParams()
  const naviTo = useNavigate()

  const albumMeta = useAtomValue(albumDetailState)
  const setAlbumMeta = useSetAtom(albumDetailState)
  const setAlbumRefreshKey = useSetAtom(albumRefreshKeyAtom)
  const [ meta, setMeta ] = useState<Album | null>(albumMeta)
  
  const fetchMeta = async id => {
    const { status, data } = await getAlbumDetail(id)
    if (status === 200) {
      setAlbumMeta(data)
      setMeta(data)
    }
  }

  const handleBack = () => { naviTo(-1) }
  useEffect(() => {
    if (!albumMeta || albumMeta.albumId !== id) {
      fetchMeta(id)
    }
  }, [id])

  const handleChange = (key: string) => e => {
    const val = e.target.value
    console.log(key, val, meta?.[key])
    setMeta({ ...meta, [key]: val })
  }

  const handleUpdate = async () => {
    if (!meta) return
    const {status, data} = await updateAlbumDetail(meta.albumId, meta)
    console.log(data, meta)
    if (status === 200) {
      setAlbumMeta(_ => ({
        ..._,
        ...meta
      }))
      setAlbumRefreshKey(k => k + 1)
      naviTo(-1)
    }
  }

  const renderMetaVal = (key: string) => {
    const hideKeys = ['musicIds', '_id', 'songs']
    const readOnlyKeys = ['path', 'size', 'albumId', 'coverId', 'coverUrl']
    if (hideKeys.includes(key)) {
      return null
    }
    let value = meta[key]
    if (readOnlyKeys.includes(key)) {
      return <p className={itemValueCls}>{value}</p>
    }
    if (!['string', 'number'].includes(typeof value)) {
      value = JSON.stringify(value)
      return <textarea value={value} className={itemAreaValueCls} onChange={handleChange(key)} />
    }
    return <input type="text" value={value} className={itemValueCls} onChange={handleChange(key)} />
  }

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden bg-bg">
        <Navibar onBack={handleBack} />
        <div className="flex-1 overflow-x-hidden overflow-y-auto pt-[14px] px-4 pb-6 flex flex-col gap-2.5">
          {meta ? Object.keys(meta).map(key => (
            <div key={key} className="flex justify-start items-center gap-3 py-2.5 px-[14px] bg-surface border border-border rounded-[var(--radius-md)]">
              <p className="flex-[0_0_84px] text-[13px] font-medium text-text-secondary">{key}</p>
              {renderMetaVal(key)}
            </div>
          )) : null }
          <button
            className="flex-none mt-3 mx-4 mb-5 h-[42px] border-none rounded-[var(--radius-md)] bg-accent text-white text-sm font-semibold cursor-pointer transition-[opacity,transform] duration-[150ms,100ms] ease-[ease] hover:opacity-[0.92] active:scale-[0.99]"
            onClick={handleUpdate}
          >
            Update
          </button>
        </div>
    </div>
  )
}

export default EditorForAlbum
