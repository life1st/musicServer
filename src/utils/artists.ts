import crypto from 'crypto'
import fs from 'fs/promises'
import { createReadStream } from 'fs'
import path from 'path'
import pinyin from 'pinyinlite'
import { ARTISTS_DIR, UPLOAD_TMP_DIR } from './path'
import { getDir } from './file'
import { isPathInsideDir } from './security'
import { ALLOWED_IMAGE_EXTENSIONS } from './uploadUtil'
import { libraryModel } from '../model/libraryModel'

export interface Artist {
    name: string;
    pinyin: string;
    cover?: string;
}

export interface ArtistsUtilOptions {
    artistsDir?: string;
    uploadTmpDir?: string;
}

const fileExists = async (filePath: string): Promise<boolean> => {
    try {
        const stat = await fs.stat(filePath)
        return stat.isFile()
    } catch {
        return false
    }
}

const computePinyin = (name: string): string => {
    if (!name) return ''
    try {
        return pinyin(name).reduce((acc: string, cur: string[]) => {
            if (!Array.isArray(cur) || cur.length === 0) return acc
            const sorted = [...cur].sort((a, b) => a.charCodeAt(0) - b.charCodeAt(0))
            return acc + (sorted[0] || '')
        }, '')
    } catch {
        return name.toLowerCase()
    }
}

const safeDecode = (value: string): string => {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

export class ArtistsUtil {
    private artistsDir: string
    private uploadTmpDir: string
    private storePath: string
    private legacyStorePath: string
    private saveTimer: NodeJS.Timeout | null = null
    private saveChain: Promise<void> = Promise.resolve()
    private dirty = false
    artists: Artist[] = []
    ready: Promise<void>

    constructor(options?: ArtistsUtilOptions) {
        this.artistsDir = path.resolve(options?.artistsDir ?? ARTISTS_DIR)
        this.uploadTmpDir = path.resolve(options?.uploadTmpDir ?? UPLOAD_TMP_DIR)
        this.storePath = path.join(this.artistsDir, 'artists.json')
        this.legacyStorePath = path.join(this.artistsDir, 'artists.txt')
        getDir(this.artistsDir)
        this.ready = this.init()
    }

    private async init(): Promise<void> {
        try {
            if (await fileExists(this.storePath)) {
                const raw = await fs.readFile(this.storePath, { encoding: 'utf-8' })
                const parsed = JSON.parse(raw)
                if (Array.isArray(parsed)) {
                    this.artists = parsed
                        .filter(item => item && typeof item.name === 'string' && item.name.trim())
                        .map(item => {
                            const cover = typeof item.cover === 'string' && item.cover && item.cover !== 'undefined'
                                ? item.cover
                                : undefined
                            return {
                                name: item.name,
                                pinyin: typeof item.pinyin === 'string' ? item.pinyin : computePinyin(item.name),
                                ...(cover ? { cover } : {}),
                            }
                        })
                    return
                }
            }

            if (await fileExists(this.legacyStorePath)) {
                const legacyRaw = await fs.readFile(this.legacyStorePath, { encoding: 'utf-8' })
                if (legacyRaw.trim()) {
                    this.artists = legacyRaw
                        .split(/\r?\n/)
                        .map(line => line.trim())
                        .filter(Boolean)
                        .map(line => {
                            const [rawName, rawPinyin, rawCover] = line.split(' ')
                            const name = safeDecode(rawName || '')
                            if (!name) return null
                            const cover = rawCover && rawCover !== 'undefined' && rawCover !== 'null'
                                ? rawCover
                                : undefined
                            return {
                                name,
                                pinyin: rawPinyin && rawPinyin !== 'undefined' ? rawPinyin : computePinyin(name),
                                ...(cover ? { cover } : {}),
                            }
                        })
                        .filter((item): item is Artist => item !== null)
                    await this.persistNow()
                }
            }
        } catch (err) {
            console.warn('[artists] failed to load artist store:', err)
        }
    }

    async getArtists(): Promise<Artist[]> {
        await this.ready
        return this.artists
    }

    async getCover(coverName?: string) {
        await this.ready
        if (!coverName || coverName === 'undefined' || coverName === 'null') {
            return null
        }

        const candidates = Array.from(new Set([
            path.basename(coverName),
            path.basename(safeDecode(coverName)),
            encodeURIComponent(coverName),
        ]))

        for (const candidate of candidates) {
            if (!candidate || candidate === '.' || candidate === '..') continue
            const coverPath = path.resolve(this.artistsDir, candidate)
            if (!isPathInsideDir(this.artistsDir, coverPath)) {
                continue
            }
            if (await fileExists(coverPath)) {
                return createReadStream(coverPath)
            }
        }

        return null
    }

    insertArtist({ name }: { name?: string }, options?: { deferSave?: boolean }) {
        if (!name || typeof name !== 'string' || !name.trim()) {
            return
        }
        const trimmed = name.trim()
        if (this.artists.some(artist => artist.name === trimmed)) {
            return
        }
        this.artists.push({
            name: trimmed,
            pinyin: computePinyin(trimmed),
        })
        this.dirty = true
        if (!options?.deferSave) {
            this.scheduleSave()
        }
    }

    async flush(): Promise<void> {
        await this.ready
        if (this.dirty || this.saveTimer) {
            await this.persistNow()
        }
    }

    async updateArtist({ name, covername }: { name?: string; covername?: string }): Promise<boolean> {
        await this.ready
        if (!name || !covername || typeof covername !== 'string') {
            return false
        }
        if (path.basename(covername) !== covername) {
            return false
        }

        const ext = path.extname(covername).toLowerCase()
        if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
            return false
        }

        const index = this.artists.findIndex(artist => artist.name === name)
        if (index < 0) {
            return false
        }

        const coverTmpPath = path.resolve(this.uploadTmpDir, covername)
        if (!isPathInsideDir(this.uploadTmpDir, coverTmpPath)) {
            return false
        }
        if (!(await fileExists(coverTmpPath))) {
            return false
        }

        const safeHash = crypto.createHash('md5').update(name).digest('hex')
        const savedCoverName = `${safeHash}${ext}`
        const coverPath = path.resolve(this.artistsDir, savedCoverName)
        if (!isPathInsideDir(this.artistsDir, coverPath)) {
            return false
        }

        getDir(this.artistsDir)
        await fs.rename(coverTmpPath, coverPath)

        const prevCover = this.artists[index].cover
        if (prevCover && prevCover !== savedCoverName && prevCover !== 'undefined') {
            const prevPath = path.resolve(this.artistsDir, path.basename(prevCover))
            if (isPathInsideDir(this.artistsDir, prevPath)) {
                try {
                    await fs.unlink(prevPath)
                } catch {
                    // ignore missing old cover
                }
            }
        }

        this.artists[index] = {
            ...this.artists[index],
            cover: savedCoverName,
        }
        await this.persistNow()
        return true
    }

    async deleteArtist({ name }: { name?: string }): Promise<boolean> {
        await this.ready
        if (!name) return false
        const prevLen = this.artists.length
        this.artists = this.artists.filter(artist => artist.name !== name)
        if (this.artists.length !== prevLen) {
            await this.persistNow()
            return true
        }
        return false
    }

    async scan() {
        await this.ready
        let pageNum = 0
        const limit = 50
        while (true) {
            const musics = await libraryModel.getMusicList(pageNum, limit)
            musics.forEach(music => {
                if (music.artist) {
                    this.insertArtist({ name: music.artist })
                }
            })
            if (musics.length < limit) {
                break
            }
            pageNum++
        }
        await this.persistNow()
    }

    private async persistNow(): Promise<void> {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer)
            this.saveTimer = null
        }
        this.dirty = false
        const writeTask = async () => {
            getDir(this.artistsDir)
            const tmpPath = `${this.storePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
            const payload = JSON.stringify(this.artists, null, 2)
            try {
                await fs.writeFile(tmpPath, payload, { encoding: 'utf-8' })
                await fs.rename(tmpPath, this.storePath)
            } catch (err) {
                try {
                    await fs.unlink(tmpPath)
                } catch {
                    // ignore cleanup failure
                }
                console.warn('[artists] failed to save artist store:', err)
            }
        }
        this.saveChain = this.saveChain.then(writeTask, writeTask)
        return this.saveChain
    }

    private scheduleSave() {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer)
        }
        this.saveTimer = setTimeout(() => {
            void this.persistNow()
        }, 50)
        this.saveTimer.unref?.()
    }
}

export const artistUtil = new ArtistsUtil()
