import fs from 'fs/promises'
import path from 'path'
import { Tags } from 'node-id3'
import { getFileId, getFileIdFromStream, getMusicID3 } from './file'
import { genCoverInfo } from './cover'
import { isMp3File, parseAudioMetadata } from './audioMetadata'
import { getAlbumId } from './album'
import { COVER_DIR } from './path'
import { Music } from '../types/Music'
import {
  coerceRawTagString,
  MetaIssue,
  parseArtistMetadata,
  sanitizeTagText,
} from './artistParser'

const LARGE_MP3_THRESHOLD = 16 * 1024 * 1024

export interface GetMusicDataOptions {
  extractCover?: boolean;
  fallbackCoverPath?: string;
  knownAlbumCovers?: Set<string>;
  stat?: { size: number; mtimeMs: number };
  musicDir?: string;
  artistAliases?: Map<string, string>;
}

const normalizeTagString = (value: unknown): string => {
  if (Array.isArray(value)) {
    return value.map(normalizeTagString).filter(Boolean).join(' ')
  }
  return coerceRawTagString(value)
}

export const genMusicKeyword = (music: Music) => {
  const title = normalizeTagString(music?.title)
  const artist = normalizeTagString(music?.artist)
  const artists = Array.isArray(music?.artists) ? music.artists.join(' ') : ''
  const albumArtist = normalizeTagString(music?.albumArtist)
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

  const keywords = [title, artist, artists, albumArtist, album, genre, dirKeywords]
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

const buildSanitizedMusicMeta = (params: {
  id: string;
  musicPath: string;
  rawTitle?: unknown;
  rawArtist?: unknown;
  rawArtists?: unknown;
  rawAlbumArtist?: unknown;
  rawAlbum?: unknown;
  rawGenre?: unknown;
  rawYear?: unknown;
  rawTrackNumber?: unknown;
  rawUnsynchronisedLyrics?: unknown;
  size: number;
  mtimeMs: number;
  artistAliases?: Map<string, string>;
}): Music => {
  const titleRes = sanitizeTagText(params.rawTitle)
  const albumRes = sanitizeTagText(params.rawAlbum)
  const genreRes = sanitizeTagText(params.rawGenre)
  const yearRes = sanitizeTagText(params.rawYear)
  const trackRes = sanitizeTagText(params.rawTrackNumber)
  const lyricsStr = normalizeTagString(params.rawUnsynchronisedLyrics)

  const parsedArtist = parseArtistMetadata(
    {
      artist: params.rawArtist,
      artists: params.rawArtists,
      albumArtist: params.rawAlbumArtist,
    },
    params.artistAliases ? { aliases: params.artistAliases } : undefined,
  )

  const metaIssues: MetaIssue[] = [...parsedArtist.metaIssues]
  if (titleRes.suspicious) metaIssues.push('mojibake_title')
  if (albumRes.suspicious) metaIssues.push('mojibake_album')

  const rawArtistRawStr = coerceRawTagString(params.rawArtist).trim()
  const meta: Music = {
    id: params.id,
    path: params.musicPath,
    title: titleRes.value || path.basename(params.musicPath),
    artist: parsedArtist.displayArtist,
    ...(rawArtistRawStr && rawArtistRawStr !== parsedArtist.displayArtist ? { rawArtist: rawArtistRawStr } : {}),
    artists: parsedArtist.artistNames,
    artistIds: parsedArtist.artistIds,
    ...(parsedArtist.albumArtistName ? { albumArtist: parsedArtist.albumArtistName } : {}),
    ...(parsedArtist.albumArtistIds.length > 0 ? { albumArtistIds: parsedArtist.albumArtistIds } : {}),
    album: albumRes.value,
    genre: genreRes.value,
    year: yearRes.value,
    size: params.size,
    mtimeMs: params.mtimeMs,
    trackNumber: trackRes.value,
    ...(metaIssues.length > 0 ? { metaIssues } : {}),
    extraInfo: {
      trackNumber: trackRes.value,
      unsynchronisedLyrics: lyricsStr,
    },
  }

  return meta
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

    const meta = buildSanitizedMusicMeta({
      id,
      musicPath,
      rawTitle: parsed.title,
      rawArtist: parsed.artist,
      rawArtists: parsed.artists,
      rawAlbumArtist: parsed.albumArtist,
      rawAlbum: parsed.album,
      rawGenre: parsed.genre,
      rawYear: parsed.year,
      rawTrackNumber: parsed.trackNumber,
      rawUnsynchronisedLyrics: parsed.unsynchronisedLyrics,
      size: stat.size,
      mtimeMs,
      artistAliases: options?.artistAliases,
    })

    await applyCover({
      meta,
      albumId,
      shouldExtractCover,
      existingCoverUrl,
      coverBuf: parsed.coverBuf,
      fallbackCoverPath: options?.fallbackCoverPath,
      knownAlbumCovers: options?.knownAlbumCovers,
    })

    return meta
  }

  // For MP3 <= 16MB, prefer music-metadata for multi-value artists & albumArtist,
  // with node-id3 fallback when music-metadata yields empty tags.
  const buf = await fs.readFile(musicPath)
  const [id, parsed, id3Info] = await Promise.all([
    getFileId(buf),
    parseAudioMetadata(musicPath, { skipCovers: !shouldExtractCover })
      .catch(() => ({} as Awaited<ReturnType<typeof parseAudioMetadata>>)),
    getMusicID3(buf),
  ])

  const rawTitle = parsed.title || id3Info.title
  const rawArtist = parsed.artist || id3Info.artist
  const rawArtists = parsed.artists
  const rawAlbumArtist = parsed.albumArtist || (id3Info as any).performerInfo
  const rawAlbum = parsed.album || id3Info.album
  const rawGenre = parsed.genre || id3Info.genre
  const rawYear = parsed.year || id3Info.year
  const rawTrackNumber = parsed.trackNumber || id3Info.trackNumber
  const rawUnsynchronisedLyrics = parsed.unsynchronisedLyrics || id3Info.unsynchronisedLyrics

  const meta = buildSanitizedMusicMeta({
    id,
    musicPath,
    rawTitle,
    rawArtist,
    rawArtists,
    rawAlbumArtist,
    rawAlbum,
    rawGenre,
    rawYear,
    rawTrackNumber,
    rawUnsynchronisedLyrics,
    size: stat.size,
    mtimeMs,
    artistAliases: options?.artistAliases,
  })

  await applyCover({
    meta,
    albumId,
    shouldExtractCover,
    existingCoverUrl,
    id3Tags: id3Info,
    coverBuf: parsed.coverBuf,
    fallbackCoverPath: options?.fallbackCoverPath,
    knownAlbumCovers: options?.knownAlbumCovers,
  })

  return meta
}
