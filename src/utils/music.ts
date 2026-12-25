import fs from 'fs/promises'
import path from 'path'
import { getFileIdFromStream } from './file'
import { genCoverInfo } from './cover'
import { parseAudioMetadata } from './audioMetadata'
import { getAlbumId } from './album'
import { COVER_DIR } from './path'
import { Music } from '../types/Music'
import {
  coerceRawTagString,
  MetaIssue,
  parseArtistMetadata,
  sanitizeTagText,
} from './artistParser'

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

const applyCover = async (params: {
  meta: Music;
  albumId: string;
  shouldExtractCover: boolean;
  existingCoverUrl: string;
  coverBuf?: Buffer;
  fallbackCoverPath?: string;
  knownAlbumCovers?: Set<string>;
}) => {
  const {
    meta,
    albumId,
    shouldExtractCover,
    existingCoverUrl,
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

  if (coverBuf) {
    const { coverId, coverUrl } = await genCoverInfo({
      music: meta,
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
  return {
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

  // Always stream-hash (64KB chunks) + music-metadata header read to avoid
  // loading entire audio files into heap across worker threads.
  const [id, parsed] = await Promise.all([
    getFileIdFromStream(musicPath),
    parseAudioMetadata(musicPath, { skipCovers: !shouldExtractCover })
      .catch(() => ({} as Awaited<ReturnType<typeof parseAudioMetadata>>)),
  ])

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
