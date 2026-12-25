import fs from 'fs/promises'
import path from 'path'
import { getDir, getFileId } from './file'
import { parseAudioMetadata } from './audioMetadata'
import { Music } from '../types/Music'
import { COVER_DIR } from './path'
import { genAlbumInfo } from './album'

export const genCoverInfo = async (params: {
    music: Music;
    coverBuf?: Buffer;
    albumId?: string;
}): Promise<{
    coverUrl: string;
    coverId: string;
}> => {
    let { music, coverBuf, albumId } = params
    let coverUrl = ''
    let coverId = ''

    if (!coverBuf && music?.path) {
        try {
            const parsed = await parseAudioMetadata(music.path, { skipCovers: false })
            coverBuf = parsed.coverBuf
        } catch {
            // ignore unreadable cover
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
