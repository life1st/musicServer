import fs from 'fs/promises'
import path from 'path'
import { Tags } from 'node-id3'
import { getFileId, getFileIdFromStream, getMusicID3 } from './file'
import { genCoverInfo } from './cover'
import { isMp3File, parseAudioMetadata } from './audioMetadata'
import { getAlbumId } from './album'
import { COVER_DIR } from './path'
import { Music } from '../types/Music'

const LARGE_MP3_THRESHOLD = 16 * 1024 * 1024

export interface GetMusicDataOptions {
  extractCover?: boolean;
  fallbackCoverPath?: string;
  knownAlbumCovers?: Set<string>;
  stat?: { size: number; mtimeMs: number };
  musicDir?: string;
}

const normalizeTagString = (value: unknown): string => {
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) {
    return value.map(normalizeTagString).filter(Boolean).join(' ')
  }
  if (value && typeof value === 'object' && 'text' in value) {
    const text = (value as { text?: unknown }).text
    if (typeof text === 'string') return text
  }
  return ''
}

export const genMusicKeyword = (music: Music) => {
  const title = normalizeTagString(music?.title)
  const artist = normalizeTagString(music?.artist)
  const album = normalizeTagString(music?.album)
  const genre = normalizeTagString(music?.genre)
  const musicPath = normalizeTagString(music?.path)

  const extname = path.extname(musicPath)
  const [
    dirs,
    basename,
  ] = [
    path.dirname(musicPath).split(path.sep),
    path.basename(musicPath, extname),
  ]
  const dirKeywords = dirs.length > 2 ? [dirs.pop(), dirs.pop()].join(' ') : (dirs.pop() || '')

  const keywords = [title, artist, album, genre, dirKeywords]
  if (basename && !title.includes(basename)) {
    keywords.push(basename)
  }
  return keywords
    .map(normalizeTagString)
    .filter(Boolean)
    .map(v => {
      const lowerStr = v.toLowerCase()
      if (lowerStr === v) {
        return v
      }
      return `${lowerStr} ${v}`
    })
    .join(' ')
}

const hasEmbeddedId3Image = (id3Tags?: Tags): boolean => {
  if (!id3Tags) return false
  const { image } = id3Tags
  return typeof image !== 'string' && Boolean(image?.imageBuffer)
}

const applyCover = async (params: {
  meta: Music;
  albumId: string;
  shouldExtractCover: boolean;
  existingCoverUrl: string;
  id3Tags?: Tags;
  coverBuf?: Buffer;
  fallbackCoverPath?: string;
  knownAlbumCovers?: Set<string>;
}) => {
  const {
    meta,
    albumId,
    shouldExtractCover,
    existingCoverUrl,
    id3Tags,
    coverBuf,
    fallbackCoverPath,
    knownAlbumCovers,
  } = params

  if (existingCoverUrl) {
    meta.coverUrl = existingCoverUrl
    return
  }

  if (!shouldExtractCover) {
    return
  }

  if (coverBuf || hasEmbeddedId3Image(id3Tags)) {
    const { coverId, coverUrl } = await genCoverInfo({
      music: meta,
      id3Tags,
      coverBuf,
      albumId,
    })
    if (coverId) meta.coverId = coverId
    if (coverUrl) {
      meta.coverUrl = coverUrl
      knownAlbumCovers?.add(albumId)
    }
    return
  }

  if (fallbackCoverPath) {
    try {
      const extCoverBuf = await fs.readFile(fallbackCoverPath)
      const { coverId, coverUrl } = await genCoverInfo({
        music: meta,
        coverBuf: extCoverBuf,
        albumId,
      })
      if (coverId) meta.coverId = coverId
      if (coverUrl) {
        meta.coverUrl = coverUrl
        knownAlbumCovers?.add(albumId)
      }
    } catch {
      // ignore unreadable fallback cover file
    }
  }
}

export const getMusicData = async (
  musicPath: string,
  options?: GetMusicDataOptions
): Promise<Music> => {
  const stat = options?.stat ?? await fs.stat(musicPath)
  const albumId = getAlbumId({ path: musicPath } as Music, options?.musicDir)
  let shouldExtractCover = Boolean(options?.extractCover)
  let existingCoverUrl = ''

  if (shouldExtractCover && options?.knownAlbumCovers?.has(albumId)) {
    shouldExtractCover = false
    existingCoverUrl = path.join(COVER_DIR, `${albumId}.jpg`)
  }

  const mtimeMs = Math.floor(stat.mtimeMs)

  if (!isMp3File(musicPath) || stat.size > LARGE_MP3_THRESHOLD) {
    const parsed = await parseAudioMetadata(musicPath, { skipCovers: !shouldExtractCover })
      .catch(() => ({} as Awaited<ReturnType<typeof parseAudioMetadata>>))
    const id = await getFileIdFromStream(musicPath)

    const {
      title,
      artist = '',
      album = '',
      genre = '',
      year = '',
      trackNumber = '',
      unsynchronisedLyrics = '',
      coverBuf,
    } = parsed

    const meta: Music = {
      id,
      path: musicPath,
      title: normalizeTagString(title) || path.basename(musicPath),
      artist: normalizeTagString(artist),
      album: normalizeTagString(album),
      genre: normalizeTagString(genre),
      year: normalizeTagString(year),
      size: stat.size,
      mtimeMs,
      trackNumber: normalizeTagString(trackNumber),
      extraInfo: {
        trackNumber: normalizeTagString(trackNumber),
        unsynchronisedLyrics: normalizeTagString(unsynchronisedLyrics),
      },
    }

    await applyCover({
      meta,
      albumId,
      shouldExtractCover,
      existingCoverUrl,
      coverBuf,
      fallbackCoverPath: options?.fallbackCoverPath,
      knownAlbumCovers: options?.knownAlbumCovers,
    })

    return meta
  }

  const buf = await fs.readFile(musicPath)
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
      const parsed = await parseAudioMetadata(musicPath, { skipCovers: !shouldExtractCover })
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
    title: normalizeTagString(title) || path.basename(musicPath),
    artist: normalizeTagString(artist),
    album: normalizeTagString(album),
    genre: normalizeTagString(genre),
    year: normalizeTagString(year),
    size: stat.size,
    mtimeMs,
    trackNumber: normalizeTagString(trackNumber),
    extraInfo: {
      trackNumber: normalizeTagString(trackNumber),
      unsynchronisedLyrics: normalizeTagString(unsynchronisedLyrics),
    },
  }

  await applyCover({
    meta,
    albumId,
    shouldExtractCover,
    existingCoverUrl,
    id3Tags: info,
    coverBuf: fallbackCoverBuf,
    fallbackCoverPath: options?.fallbackCoverPath,
    knownAlbumCovers: options?.knownAlbumCovers,
  })

  return meta
}
