import os from 'os'
import path from 'path'
import { env } from './env'

const HOME_DIR = os.homedir()

export const CONFIG_DIR =
    process.env.MUSIC_SERVER_CONFIG_DIR ||
    (env.isDev ? path.join(HOME_DIR, 'Documents/musicServer/config') : path.resolve('/config'))
export const MUSIC_DIR =
    process.env.MUSIC_SERVER_MUSIC_DIR ||
    (env.isDev ? path.join(HOME_DIR, 'Documents/music') : path.resolve('/music'))

export const COVER_DIR = path.join(CONFIG_DIR, 'cover')
export const LRC_DIR = path.join(CONFIG_DIR, 'lrc')
export const ARTISTS_DIR = path.join(CONFIG_DIR, 'artists')
export const DB_DIR = path.join(CONFIG_DIR, 'db')
export const UPLOAD_TMP_DIR = path.join(CONFIG_DIR, 'upload_tmp')
export const TRANSCODE_CACHE_DIR = path.join(CONFIG_DIR, 'transcode_cache')

export const STATIC_DIR = 'dist/static'
