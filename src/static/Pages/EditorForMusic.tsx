import * as React from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useSetAtom } from 'jotai'
import { getMusicMeta, updateMeta } from '../API'
import { Music } from '../../types/Music'
import { libraryRefreshKeyAtom } from '../model/settings'
import Navibar from '../Components/Navibar'
import { copyText } from '../utils'
import { loading } from '../Components/ModalBox/Loading'
import { toast } from '../Components/ModalBox/Toast'

const { useEffect, useState } = React
const itemValueCls =
  'flex-1 min-w-0 h-9 px-2.5 box-border rounded-[var(--radius-sm)] border border-border bg-surface-elevated text-text text-sm outline-none transition-[border-color,box-shadow] duration-150 ease-[ease] focus:border-accent focus:shadow-[0_0_0_2px_var(--accent-soft)]'
const itemAreaValueCls =
  'flex-1 min-w-0 min-h-[4.5em] py-2 px-2.5 box-border rounded-[var(--radius-sm)] border border-border bg-surface-elevated text-text text-sm leading-[1.5] outline-none resize-y transition-[border-color,box-shadow] duration-150 ease-[ease] focus:border-accent focus:shadow-[0_0_0_2px_var(--accent-soft)]'

const EditorForMusic = (props) => {
  const { id } = useParams()
  const [ meta, setMeta ] = useState<Music>({} as Music)
  const setLibraryRefreshKey = useSetAtom(libraryRefreshKeyAtom)
  const naviTo = useNavigate()
  
  const fetchMeta = async (id) => {
    const { status, data } = await getMusicMeta(id)
    if (status === 200) {
      setMeta(data.music)
    }
  }
  const handleBack = () => { naviTo(-1) }
  useEffect(() => {
    fetchMeta(id)
  }, [id])

  const handleChange = (key: string) => e => {
    let val = e.target.value
    console.log(key, val)
    if (!['string', 'number'].includes(typeof meta[key])) {
      try {
        val = JSON.parse(val)
      } catch {
        console.log('parse object error.')
        return
      }
    }
    setMeta({ ...meta, [key]: val })
  }

  const handleUpdate = async () => {
    const handleLoadingFinish = loading({ text: 'saving...' })
    const {status, data} = await updateMeta(meta.id, meta)
    console.log(data)
    handleLoadingFinish()
    if (status === 200) {
      setLibraryRefreshKey(k => k + 1)
      toast({ text: 'save success' })
      handleBack()
    }
  }

  const handleCopy = async (text: string) => {
    const res = await copyText(text)
    console.log(`${text} ${res ? 'copy success' : 'copy failed'}`)
  }
  const renderMetaVal = (key: string) => {
    const hideKeys = ['id']
    const readOnlyKeys = ['path', 'size', 'albumId']
    if (hideKeys.includes(key)) {
      return null
    }
    let value = meta[key]
    if (key === 'size') {
      value = (value / 1024 / 1024).toFixed(2) + ' M'
    }
    if (key === 'path' && typeof value === 'string') {
      return <p className={itemValueCls}>{value.split('/').map((p, idx) => (
        <span className="text-text py-0.5 px-1 rounded-[var(--radius-xs)] transition-colors duration-150 ease-[ease] hover:bg-accent-soft hover:text-accent hover:cursor-pointer" key={`${p}-${idx}`} onClick={() => {handleCopy(p)}}>{p} /</span>
      ))}</p>
    }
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
          { Object.keys(meta).map(key => (
            <div key={key} className="flex justify-start items-center gap-3 py-2.5 px-[14px] bg-surface border border-border rounded-[var(--radius-md)]">
              <p className="flex-[0_0_84px] text-[13px] font-medium text-text-secondary">{key}</p>
              {renderMetaVal(key)}
            </div>
          )) }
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

export default EditorForMusic
