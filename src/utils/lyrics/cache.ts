import fs from 'fs/promises'
import path from 'path'
import { getDir } from '../file'
import { LRC_DIR, MUSIC_DIR } from '../path'

export interface LyricCacheOptions {
    musicDir?: string;
    lrcDir?: string;
}

getDir(LRC_DIR)

export const resolveLyricCachePath = (
    musicPath: string,
    options?: LyricCacheOptions,
): string => {
    if (!musicPath || typeof musicPath !== 'string') {
        throw new Error('musicPath is required to resolve lyric cache path')
    }

    const resolvedMusicDir = path.resolve(options?.musicDir ?? MUSIC_DIR)
    const resolvedLrcDir = path.resolve(options?.lrcDir ?? LRC_DIR)
    const resolvedMusicPath = path.resolve(musicPath)

    let rel = path.relative(resolvedMusicDir, resolvedMusicPath)
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
        const root = path.parse(resolvedMusicPath).root
        rel = path.relative(root, resolvedMusicPath)
    }

    if (!rel) {
        throw new Error(`Invalid musicPath for lyric cache: ${musicPath}`)
    }

    const parsed = path.parse(rel)
    const lrcRel = path.join(parsed.dir, `${parsed.name}.lrc`)
    const cachePath = path.resolve(resolvedLrcDir, lrcRel)

    if (!cachePath.startsWith(resolvedLrcDir + path.sep)) {
        throw new Error(`Resolved lyric cache path escapes LRC_DIR: ${cachePath}`)
    }

    return cachePath
}

export const readCachedLyric = async (
    musicPath: string,
    options?: LyricCacheOptions,
): Promise<string | null> => {
    const cachePath = resolveLyricCachePath(musicPath, options)
    try {
        const content = await fs.readFile(cachePath, { encoding: 'utf-8' })
        return content.trim() ? content : null
    } catch (err: any) {
        if (err?.code === 'ENOENT') {
            return null
        }
        throw err
    }
}

export const writeCachedLyric = async (
    musicPath: string,
    content: string,
    options?: LyricCacheOptions,
): Promise<string | null> => {
    if (!content || !content.trim()) {
        return null
    }

    const cachePath = resolveLyricCachePath(musicPath, options)
    const dir = path.dirname(cachePath)
    await fs.mkdir(dir, { recursive: true })

    const tmpPath = `${cachePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    try {
        await fs.writeFile(tmpPath, content, { encoding: 'utf-8' })
        await fs.rename(tmpPath, cachePath)
        return cachePath
    } catch (err) {
        try {
            await fs.unlink(tmpPath)
        } catch {
            // ignore cleanup failure
        }
        throw err
    }
}

export const deleteCachedLyric = async (
    musicPath: string,
    options?: LyricCacheOptions,
): Promise<boolean> => {
    const cachePath = resolveLyricCachePath(musicPath, options)
    try {
        await fs.unlink(cachePath)
        return true
    } catch (err: any) {
        if (err?.code === 'ENOENT') {
            return false
        }
        throw err
    }
}
