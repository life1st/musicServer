import fs from 'fs/promises'
import path from 'path'
import { getFileId, getFileIdFromStream, getMusicID3 } from './file'
import { genCoverInfo } from './cover'
import { isMp3File, parseAudioMetadata } from './audioMetadata'
import { Music } from '../types/Music'

export const genMusicKeyword = (music: Music) => {
  const {
    title = '', artist = '', album = '', genre = '',
    path: musicPath = '',
  } = music

  const extname = path.extname(musicPath)
  const [
    dirs,
    basename,
  ] = [
    path.dirname(musicPath).split(path.sep),
    path.basename(musicPath, extname),
  ]
  const dirKeywords = dirs.length > 2 ? [dirs.pop(), dirs.pop()].join(' ') : dirs.pop()

  const keywords = [title, artist, album, genre, dirKeywords]
  if (!title.includes(basename)) {
    keywords.push(basename)
  }
  return keywords.filter(Boolean).map(v => {
    const lowerStr = v?.toLowerCase()
    if (lowerStr === v) {
      return v
    }
    return `${v.toLowerCase()} ${v}`
  }).join(' ')
}

export const getMusicData = async (
  musicPath: string,
  options?: { extractCover?: boolean }
): Promise<Music> => {
  if (!isMp3File(musicPath)) {
    const [id, stat, parsed] = await Promise.all([
      getFileIdFromStream(musicPath),
      fs.stat(musicPath),
      parseAudioMetadata(musicPath, { skipCovers: !options?.extractCover }).catch(() => ({})),
    ])

    const {
      title,
      artist = '',
      album = '',
      genre = '',
      year = '',
      trackNumber = '',
      unsynchronisedLyrics = '',
      coverBuf,
    } = parsed as Awaited<ReturnType<typeof parseAudioMetadata>>

    const meta: Music = {
      id,
      path: musicPath,
      title: title || path.basename(musicPath),
      artist,
      album,
      genre,
      year,
      size: stat.size,
      trackNumber,
      extraInfo: {
        trackNumber,
        unsynchronisedLyrics,
      },
    }

    if (options?.extractCover && coverBuf) {
      const { coverId, coverUrl } = await genCoverInfo({ music: meta, coverBuf })
      if (coverId) meta.coverId = coverId
      if (coverUrl) meta.coverUrl = coverUrl
    }

    return meta
  }

  const [buf, stat] = await Promise.all([
    fs.readFile(musicPath),
    fs.stat(musicPath),
  ])

  const [id, info] = await Promise.all([
    getFileId(buf),
    getMusicID3(buf),
  ])

  let {
    title, artist = '', album = '', genre = '',
    trackNumber = '', unsynchronisedLyrics = '', year = '',
  } = info

  let fallbackCoverBuf: Buffer | undefined
  if (!title && !artist && !album) {
    try {
      const parsed = await parseAudioMetadata(musicPath, { skipCovers: !options?.extractCover })
      title = parsed.title || title
      artist = parsed.artist || artist
      album = parsed.album || album
      genre = parsed.genre || genre
      year = parsed.year || year
      trackNumber = parsed.trackNumber || trackNumber
      unsynchronisedLyrics = parsed.unsynchronisedLyrics || unsynchronisedLyrics
      fallbackCoverBuf = parsed.coverBuf
    } catch {
      // keep existing ID3 result
    }
  }

  const meta: Music = {
    id,
    path: musicPath,
    title: title || path.basename(musicPath),
    artist,
    album,
    genre,
    year,
    size: stat.size,
    trackNumber,
    extraInfo: {
      trackNumber,
      unsynchronisedLyrics,
    },
  }

  if (options?.extractCover) {
    const { coverId, coverUrl } = await genCoverInfo({
      music: meta,
      id3Tags: info,
      coverBuf: fallbackCoverBuf,
    })
    if (coverId) meta.coverId = coverId
    if (coverUrl) meta.coverUrl = coverUrl
  }

  return meta
}
