import crypto from 'crypto'
import { execFile } from 'child_process'
import { createReadStream, existsSync, mkdirSync, writeFileSync } from 'fs'
import fs from 'fs/promises'
import path from 'path'
import { promisify } from 'util'
import ID3 from 'node-id3'

const execFileAsync = promisify(execFile)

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

const NON_MP3_FFMPEG_EXTENSIONS = new Set([
    '.flac',
    '.m4a',
    '.mp4',
    '.aac',
    '.ogg',
    '.opus',
])

const FFMPEG_TAG_MAP: Array<[keyof ID3.Tags, string]> = [
    ['title', 'title'],
    ['artist', 'artist'],
    ['album', 'album'],
    ['year', 'date'],
    ['genre', 'genre'],
    ['trackNumber', 'track'],
]

export const buildFfmpegMetadataArgs = (
    inputPath: string,
    outputPath: string,
    tags: ID3.Tags
): string[] => {
    const ext = path.extname(inputPath).toLowerCase()
    const args: string[] = [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-i',
        inputPath,
        '-map',
        '0',
        '-c',
        'copy',
        '-map_metadata',
        '0',
    ]

    for (const [srcKey, metaKey] of FFMPEG_TAG_MAP) {
        const rawVal = (tags as Record<string, unknown>)[srcKey as string]
        if (rawVal === undefined || rawVal === null) continue
        const strVal = String(rawVal)
        args.push('-metadata', `${metaKey}=${strVal}`)
    }

    if (ext === '.mp4' || ext === '.m4a') {
        args.push('-movflags', '+faststart')
    }

    args.push(outputPath)
    return args
}

const updateWavId3Chunk = async (filePath: string, tags: ID3.Tags): Promise<boolean> => {
    const dir = path.dirname(filePath)
    const base = path.basename(filePath, '.wav')
    const nonce = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const tmpPath = path.join(dir, `.${base}.mies-tmp-${nonce}.wav`)

    try {
        const buf = await fs.readFile(filePath)
        if (buf.length < 12 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
            return false
        }

        const keptChunks: Buffer[] = []
        let existingId3: ID3.Tags = {}
        let offset = 12
        while (offset + 8 <= buf.length) {
            const chunkId = buf.toString('ascii', offset, offset + 4)
            const chunkSize = buf.readUInt32LE(offset + 4)
            const paddedSize = chunkSize + (chunkSize % 2)
            const chunkEnd = Math.min(buf.length, offset + 8 + paddedSize)
            if (chunkId === 'id3 ' || chunkId === 'ID3 ') {
                try {
                    existingId3 = ID3.read(buf.subarray(offset + 8, Math.min(buf.length, offset + 8 + chunkSize)))
                } catch {
                    existingId3 = {}
                }
            } else if (chunkId === 'LIST' && offset + 12 <= buf.length && buf.toString('ascii', offset + 8, offset + 12) === 'INFO') {
                // Drop legacy Latin-1 RIFF INFO chunk so Unicode ID3v2 chunk is authoritative
            } else {
                keptChunks.push(buf.subarray(offset, chunkEnd))
            }
            offset = chunkEnd
        }

        const mergedTags: ID3.Tags = { ...existingId3, ...tags }
        const id3Buf = ID3.create(mergedTags)
        const id3Header = Buffer.alloc(8)
        id3Header.write('id3 ', 0, 4, 'ascii')
        id3Header.writeUInt32LE(id3Buf.length, 4)
        const pad = id3Buf.length % 2 === 1 ? Buffer.from([0]) : Buffer.alloc(0)

        const bodyParts = [...keptChunks, id3Header, id3Buf, pad]
        const bodyLen = bodyParts.reduce((sum, part) => sum + part.length, 0)
        const riffHeader = Buffer.alloc(12)
        riffHeader.write('RIFF', 0, 4, 'ascii')
        riffHeader.writeUInt32LE(4 + bodyLen, 4)
        riffHeader.write('WAVE', 8, 4, 'ascii')

        await fs.writeFile(tmpPath, Buffer.concat([riffHeader, ...bodyParts]))
        await fs.rename(tmpPath, filePath)
        return true
    } catch (err) {
        console.warn(`[updateMusicID3] wav id3 writeback failed for ${filePath}:`, err)
        await fs.unlink(tmpPath).catch(() => {})
        return false
    }
}

const updateNonMp3MetadataWithFfmpeg = async (
    filePath: string,
    tags: ID3.Tags
): Promise<boolean> => {
    const ext = path.extname(filePath).toLowerCase()
    const dir = path.dirname(filePath)
    const base = path.basename(filePath, ext)
    const nonce = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const tmpPath = path.join(dir, `.${base}.mies-tmp-${nonce}${ext}`)

    try {
        const args = buildFfmpegMetadataArgs(filePath, tmpPath, tags)
        await execFileAsync('ffmpeg', args, { timeout: 60_000 })
        const stat = await fs.stat(tmpPath)
        if (!stat.isFile() || stat.size <= 0) {
            await fs.unlink(tmpPath).catch(() => {})
            return false
        }
        await fs.rename(tmpPath, filePath)
        return true
    } catch (err) {
        console.warn(`[updateMusicID3] ffmpeg writeback failed for ${filePath}:`, err)
        await fs.unlink(tmpPath).catch(() => {})
        return false
    }
}

export const updateMusicID3 = async (filePath: string, tags: ID3.Tags): Promise<boolean> => {
    const ext = path.extname(filePath).toLowerCase()
    if (ext === '.mp3') {
        return Boolean(ID3.update(tags, filePath))
    }
    if (ext === '.wav') {
        return updateWavId3Chunk(filePath, tags)
    }
    if (NON_MP3_FFMPEG_EXTENSIONS.has(ext)) {
        return updateNonMp3MetadataWithFfmpeg(filePath, tags)
    }
    return false
}
