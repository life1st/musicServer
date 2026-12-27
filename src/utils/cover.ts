import fs from 'fs/promises'
import path from 'path'
import { getDir, getFileId } from './file'
import { parseAudioMetadata } from './audioMetadata'
import { Music } from '../types/Music'
import { COVER_DIR, MUSIC_DIR } from './path'
import { genAlbumInfo } from './album'
import { isPathInsideDir } from './security'
import type { ValidImageExt } from './coverProviderShared'

const DIR_COVER_EXTS: readonly ValidImageExt[] = ['.jpg', '.png', '.webp']

export const writeAlbumDirCover = async (
    albumDir: string,
    cover: Buffer,
    ext: ValidImageExt = '.jpg',
    options?: {
        musicDir?: string;
        overwrite?: boolean;
    },
): Promise<boolean> => {
    if (!albumDir || !cover || cover.length === 0) return false
    const resolvedRoot = path.resolve(options?.musicDir || MUSIC_DIR)
    const resolvedDir = path.resolve(albumDir)
    if (resolvedDir === resolvedRoot || !isPathInsideDir(resolvedRoot, resolvedDir)) {
        return false
    }

    try {
        const dirStat = await fs.stat(resolvedDir)
        if (!dirStat.isDirectory()) return false
    } catch {
        return false
    }

    const overwrite = options?.overwrite !== false
    if (!overwrite) {
        for (const candidateExt of ['.jpg', '.jpeg', '.png', '.webp']) {
            try {
                const stat = await fs.stat(path.join(resolvedDir, `cover${candidateExt}`))
                if (stat.isFile()) return false
            } catch {}
        }
    }

    const targetPath = path.join(resolvedDir, `cover${ext}`)
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`
    try {
        await fs.writeFile(tmpPath, cover)
        await fs.rename(tmpPath, targetPath)
        if (overwrite) {
            for (const otherExt of [...DIR_COVER_EXTS, '.jpeg']) {
                if (otherExt === ext) continue
                try {
                    await fs.unlink(path.join(resolvedDir, `cover${otherExt}`))
                } catch {}
            }
        }
        return true
    } catch (err) {
        try {
            await fs.unlink(tmpPath)
        } catch {}
        console.warn('[cover] writeAlbumDirCover failed (falling back to COVER_DIR only):', resolvedDir, err)
        return false
    }
}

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
        } catch {}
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
        } catch {}
    }

    const tmpPath = `${coverPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    try {
        await fs.writeFile(tmpPath, cover)
        await fs.rename(tmpPath, coverPath)
        return coverPath
    } catch (e) {
        try {
            await fs.unlink(tmpPath)
        } catch {}
        console.log('saveCoverFile error:', e)
        return null
    }
}

getDir(COVER_DIR)
