import fs from 'fs'
import os from 'os'
import path from 'path'
import { env } from './env'

const HOME_DIR = os.homedir()
export const DEFAULT_TRANSCODE_VOLUME_DIR = path.resolve('/transcode')

export const CONFIG_DIR =
    process.env.MUSIC_SERVER_CONFIG_DIR ||
    (env.isDev ? path.join(HOME_DIR, 'Documents/musicServer/config') : path.resolve('/config'))
export const MUSIC_DIR =
    process.env.MUSIC_SERVER_MUSIC_DIR ||
    (env.isDev ? path.join(HOME_DIR, 'Documents/music') : path.resolve('/music'))

const isExistingDirectory = (dirPath: string): boolean => {
    try {
        return fs.statSync(dirPath).isDirectory()
    } catch {
        return false
    }
}

export interface ResolveTranscodeCacheDirOptions {
    envDir?: string;
    legacyEnvDir?: string;
    configDir?: string;
    isDev?: boolean;
    defaultVolumeDir?: string;
    dirExists?: (dirPath: string) => boolean;
}

export const resolveTranscodeCacheDir = (options?: ResolveTranscodeCacheDirOptions): string => {
    const primaryEnv = (options?.envDir !== undefined ? options.envDir : process.env.MUSIC_SERVER_TRANSCODE_DIR)?.trim()
    if (primaryEnv) {
        return path.resolve(primaryEnv)
    }

    const legacyEnv = (options?.legacyEnvDir !== undefined ? options.legacyEnvDir : process.env.MUSIC_SERVER_TRANSCODE_CACHE_DIR)?.trim()
    if (legacyEnv) {
        return path.resolve(legacyEnv)
    }

    const isDevMode = options?.isDev !== undefined ? options.isDev : env.isDev
    const volumeDir = options?.defaultVolumeDir || DEFAULT_TRANSCODE_VOLUME_DIR
    const checkDirExists = options?.dirExists || isExistingDirectory
    if (!isDevMode && checkDirExists(volumeDir)) {
        return path.resolve(volumeDir)
    }

    const baseConfigDir = options?.configDir || CONFIG_DIR
    return path.join(baseConfigDir, 'transcode_cache')
}

export const COVER_DIR = path.join(CONFIG_DIR, 'cover')
export const COVER_CACHE_DIR = path.join(CONFIG_DIR, 'cover_cache')
export const LRC_DIR = path.join(CONFIG_DIR, 'lrc')
export const ARTISTS_DIR = path.join(CONFIG_DIR, 'artists')
export const DB_DIR = path.join(CONFIG_DIR, 'db')
export const UPLOAD_TMP_DIR = path.join(CONFIG_DIR, 'upload_tmp')
export const TRANSCODE_CACHE_DIR = resolveTranscodeCacheDir()

export const STATIC_DIR = 'dist/static'
