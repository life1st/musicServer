import path from 'path'
import * as mm from 'music-metadata'
import { serializeSyltToLrc } from '../shareCommon/lrcParser'

export interface ParsedAudioMeta {
    title?: string;
    artist?: string;
    album?: string;
    genre?: string;
    year?: string;
    trackNumber?: string;
    unsynchronisedLyrics?: string;
    coverBuf?: Buffer;
}

export const isMp3File = (filePath: string): boolean => {
    return path.extname(filePath || '').toLowerCase() === '.mp3'
}

const formatLyricsFromTags = (lyrics?: mm.ILyricsTag[]): string => {
    if (!Array.isArray(lyrics) || lyrics.length === 0) {
        return ''
    }
    for (const item of lyrics) {
        if (Array.isArray(item.syncText) && item.syncText.length > 0) {
            const syltItems = item.syncText
                .filter(entry => typeof entry.timestamp === 'number' && entry.text)
                .map(entry => ({
                    text: entry.text,
                    timeStamp: entry.timestamp as number,
                }))
            const serialized = serializeSyltToLrc(syltItems)
            if (serialized.trim()) {
                return serialized
            }
        }
    }
    for (const item of lyrics) {
        if (typeof item.text === 'string' && item.text.trim()) {
            return item.text.trim()
        }
    }
    return ''
}

export const parseAudioMetadata = async (
    filePath: string,
    options?: { skipCovers?: boolean },
): Promise<ParsedAudioMeta> => {
    const { skipCovers = false } = options || {}
    const metadata = await mm.parseFile(filePath, { skipCovers })
    const { common } = metadata

    const trackNumber = common.trackNumber ? String(common.trackNumber) : ''

    const coverPicture = !skipCovers && Array.isArray(common.picture) && common.picture.length > 0
        ? common.picture[0]
        : undefined
    const coverBuf = coverPicture?.data ? Buffer.from(coverPicture.data) : undefined

    return {
        title: common.title || undefined,
        artist: common.artist || common.artists?.join(' / ') || undefined,
        album: common.album || undefined,
        genre: common.genres?.[0] || undefined,
        year: common.year ? String(common.year) : undefined,
        trackNumber: trackNumber || undefined,
        unsynchronisedLyrics: formatLyricsFromTags(common.lyrics) || undefined,
        coverBuf,
    }
}
