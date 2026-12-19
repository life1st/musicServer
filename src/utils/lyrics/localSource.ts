import fs from 'fs/promises'
import path from 'path'
import { parseLrc, serializeSyltToLrc } from '../../shareCommon/lrcParser'
import { Music } from '../../types/Music'
import { getMusicID3 } from '../file'

export const decodeLyricBuffer = (buf: Buffer): string => {
    if (!buf || buf.length === 0) {
        return ''
    }

    let decoded = ''
    if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
        decoded = buf.subarray(2).toString('utf16le')
    } else if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
        const payload = Buffer.from(buf.subarray(2))
        for (let i = 0; i + 1 < payload.length; i += 2) {
            const tmp = payload[i]
            payload[i] = payload[i + 1]
            payload[i + 1] = tmp
        }
        decoded = payload.toString('utf16le')
    } else {
        try {
            decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf)
        } catch {
            try {
                decoded = new TextDecoder('gb18030').decode(buf)
            } catch {
                decoded = buf.toString('utf-8')
            }
        }
    }

    return decoded.replace(/^\uFEFF/, '')
}

export const readSidecarLyric = async (musicPath: string): Promise<string | null> => {
    if (!musicPath) {
        return null
    }

    const parsed = path.parse(musicPath)
    const exactPath = path.join(parsed.dir, `${parsed.name}.lrc`)

    let targetPath: string | null = null
    try {
        await fs.access(exactPath)
        targetPath = exactPath
    } catch (err: any) {
        if (err?.code !== 'ENOENT') {
            return null
        }
        try {
            const targetLower = `${parsed.name}.lrc`.toLowerCase()
            const entries = await fs.readdir(parsed.dir)
            const matched = entries.find(entry => entry.toLowerCase() === targetLower)
            if (matched) {
                targetPath = path.join(parsed.dir, matched)
            }
        } catch {
            return null
        }
    }

    if (!targetPath) {
        return null
    }

    try {
        const buf = await fs.readFile(targetPath)
        const text = decodeLyricBuffer(buf)
        return text.trim() ? text : null
    } catch {
        return null
    }
}

const extractUnsyncedText = (raw: unknown): string => {
    if (!raw) return ''
    if (typeof raw === 'string') return raw.trim()
    if (typeof raw === 'object' && 'text' in raw) {
        const text = (raw as { text?: unknown }).text
        return typeof text === 'string' ? text.trim() : ''
    }
    return ''
}

export const extractEmbeddedLyric = async (music: Music): Promise<string | null> => {
    if (!music) {
        return null
    }

    const extraInfo = music.extraInfo as { unsynchronisedLyrics?: unknown } | undefined
    const dbText = extractUnsyncedText(extraInfo?.unsynchronisedLyrics)
    if (dbText && parseLrc(dbText).synced) {
        return dbText
    }

    const dbPlainText = dbText || null

    if (!music.path) {
        return dbPlainText
    }

    try {
        const buf = await fs.readFile(music.path)
        const tags = await getMusicID3(buf)

        if (Array.isArray(tags?.synchronisedLyrics)) {
            for (const sylt of tags.synchronisedLyrics) {
                if (
                    sylt?.timeStampFormat === 2 &&
                    Array.isArray(sylt.synchronisedText) &&
                    sylt.synchronisedText.length > 0
                ) {
                    const lrc = serializeSyltToLrc(sylt.synchronisedText)
                    if (lrc.trim()) {
                        return lrc
                    }
                }
            }
        }

        const usltText = extractUnsyncedText(tags?.unsynchronisedLyrics)
        if (usltText) {
            return usltText
        }
    } catch {
        // File missing or unreadable; fall back to cached DB text if any
    }

    return dbPlainText
}
