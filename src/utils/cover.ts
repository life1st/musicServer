import fs from 'fs/promises'
import path from 'path'
import { Tags } from 'node-id3'
import { getMusicID3, getFileId } from './file'
import { isMp3File, parseAudioMetadata } from './audioMetadata'
import { Music } from '../types/Music'
import { COVER_DIR } from './path'
import { getDir } from './file'
import { genAlbumInfo } from './album'

export const genCoverInfo = async (params: {
    music: Music;
    id3Tags?: Tags;
    coverBuf?: Buffer;
    albumId?: string;
}): Promise<{
    coverUrl: string;
    coverId: string;
}> => {
    let { music, id3Tags, coverBuf, albumId } = params
    let coverUrl = ''
    let coverId = ''

    if (!coverBuf && !id3Tags && music?.path) {
        if (isMp3File(music.path)) {
            const musicBuf = await fs.readFile(music.path)
            id3Tags = await getMusicID3(musicBuf)
        } else {
            try {
                const parsed = await parseAudioMetadata(music.path, { skipCovers: false })
                coverBuf = parsed.coverBuf
            } catch {
                // ignore unreadable non-mp3 cover
            }
        }
    }
    if (id3Tags && !coverBuf) {
        const { image } = id3Tags
        if (typeof image !== 'string' && image?.imageBuffer) {
            coverBuf = image.imageBuffer
        }
    }
    if (coverBuf) {
        const targetAlbumId = albumId || genAlbumInfo(music).albumId
        const savePath = await saveCoverFile(coverBuf, targetAlbumId)
        if (savePath) {
            coverUrl = savePath
            coverId = await getFileId(coverBuf)
        }
    }

    return { coverUrl, coverId }
}

export const saveCoverFile = async (cover: Buffer, coverName: string, config: {
    overwrite?: boolean;
    coverDir?: string;
} = {}): Promise<string | null> => {
    const { overwrite = false, coverDir = COVER_DIR } = config
    getDir(coverDir)

    const safeName = path.basename(coverName)
    const coverPath = path.join(coverDir, `${safeName}.jpg`)
    if (!overwrite) {
        try {
            const stat = await fs.stat(coverPath)
            if (stat.isFile()) {
                return coverPath
            }
        } catch {
            // file does not exist yet
        }
    }

    const tmpPath = `${coverPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    try {
        await fs.writeFile(tmpPath, cover)
        await fs.rename(tmpPath, coverPath)
        return coverPath
    } catch (e) {
        try {
            await fs.unlink(tmpPath)
        } catch {
            // ignore cleanup failure
        }
        console.log('saveCoverFile error:', e)
        return null
    }
}

getDir(COVER_DIR)
