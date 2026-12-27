import * as React from 'react'
import axios from 'axios'
import { useNavigate } from 'react-router-dom'
import { useAtom } from 'jotai'
import { artistState } from '../model/artistEditor'
import { ROUTES } from '../consts'
import Navibar from '../Components/Navibar'
import Cover from '../Components/Cover'
import { toast } from '../Components/ModalBox/Toast'

const { useEffect, useState } = React
const EditorForArtist = (props) => {
  const [artist, setArtist] = useAtom(artistState)
  const [ covername, setCovername ] = useState('')
  const naviTo = useNavigate()
  useEffect(() => {
    if (Object.keys(artist).every(k => !artist[k])) {
      naviTo(ROUTES.ARTISTS)
    }
  }, [])

  const handlePreview = async (file) => {
    const fileReader = new FileReader()
    const url = await new Promise<string>((resolve) => {
      fileReader.onload = (e) => {
        resolve(String(e.target?.result || ''))
      }
      fileReader.readAsDataURL(file)
    })
    setArtist({
      ...artist,
      cover: url,
    })
  }
  const handleInput = (e) => {
    console.log('input', e)
  }
  const handleUpload = async (e) => {
    console.log('upload', e.target.files)
    const file = e.target.files[0]
    handlePreview(file)
    const formdata = new FormData()
    formdata.append('file', file)
    formdata.append('name', artist.name)
    axios.post('/file/cover', formdata).then(resp => {
      if (resp.data?.success) {
        setCovername(resp.data.filename)
      }
    })
  }
  const handleSubmit = () => {
    if (!covername) {
      return
    }
    axios.post(`/api/artist/${encodeURIComponent(artist.name)}`, {
      covername
    }).then(resp => {
      if (resp.data?.status) {
        naviTo(ROUTES.ARTISTS)
      } else {
        toast({text: 'update failed.'})
      }
    })
  }
  const submitButton = (
    <button
      type="button"
      disabled={!covername}
      className="h-8 px-3.5 border-none rounded-[var(--radius-pill)] bg-accent text-white text-xs font-semibold cursor-pointer inline-flex items-center justify-center transition-[opacity,transform] duration-[150ms,100ms] ease-[ease] hover:opacity-[0.92] active:scale-[0.98] disabled:opacity-50 disabled:cursor-not-allowed"
      onClick={handleSubmit}
    >
      Submit
    </button>
  )

  return (
    <div className="flex flex-1 min-h-0 flex-col overflow-hidden bg-bg">
      <Navibar title={artist.name || '编辑歌手'} rightNode={submitButton} />
      <div className="flex-1 overflow-x-hidden overflow-y-auto pt-[14px] px-4 pb-6 flex flex-col gap-3">
        <p>
          <input type="text" value={artist.name} onChange={handleInput} />
        </p>
        <p>
          <Cover
            defaultSrc={require('../imgs/ic-artist-default.svg')}
            src={artist.cover}
            disablePreview={true}
            className="w-28 h-28 rounded-[var(--radius-md)] object-cover bg-surface-elevated border border-border"
          />
          <input type="file" onChange={handleUpload} />
        </p>
      </div>
    </div>
  )
}

export default EditorForArtist
