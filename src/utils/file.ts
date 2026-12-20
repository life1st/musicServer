import crypto from 'crypto'
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'fs'
import path from 'path'
import ID3 from 'node-id3'

export const AUDIO_EXTENSIONS = new Set([
    '.mp3',
    '.flac',
    '.m4a',
    '.mp4',
    '.aac',
    '.ogg',
    '.wav',
    '.opus',
])

export const getDir = (dirPath: string): string => {
    if (!existsSync(dirPath)) {
        mkdirSync(dirPath, { recursive: true })
    }
    return dirPath
}

export const genFile = async (filePath: string): Promise<string> => {
    if (!existsSync(filePath)) {
        writeFileSync(filePath, '')
    }
    return filePath
}

export const isMusicFile = (filePath: string): boolean => {
    if (!filePath || typeof filePath !== 'string') {
        return false
    }
    return AUDIO_EXTENSIONS.has(path.extname(filePath).toLowerCase())
}

export const getFileId = async (fileBuf: Buffer): Promise<string> => {
    try {
        return crypto.createHash('md5').update(fileBuf).digest('hex')
    } catch {
        return ''
    }
}

export const getFileIdFromStream = (filePath: string): Promise<string> => {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('md5')
        const stream = createReadStream(filePath)
        stream.on('data', chunk => hash.update(chunk))
        stream.on('end', () => resolve(hash.digest('hex')))
        stream.on('error', err => reject(err))
    })
}

export const getMusicID3 = async (fileBuf: Buffer): Promise<ID3.Tags> => {
    try {
        return ID3.read(fileBuf)
    } catch {
        console.log('get ID3 fail')
        return {}
    }
}

export const updateMusicID3 = async (filePath: string, tags: ID3.Tags): Promise<boolean> => {
    return Boolean(ID3.update(tags, filePath))
}
