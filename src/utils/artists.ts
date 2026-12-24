import crypto from 'crypto'
import fs from 'fs/promises'
import { createReadStream } from 'fs'
import path from 'path'
import pinyin from 'pinyinlite'
import { ARTISTS_DIR, COVER_DIR, UPLOAD_TMP_DIR } from './path'
import { getDir } from './file'
import { isPathInsideDir } from './security'
import { ALLOWED_IMAGE_EXTENSIONS } from './uploadUtil'
import { libraryModel } from '../model/libraryModel'
import { albumModel } from '../model/albumModel'
import { excludeProps } from './obj'
import type { Music } from '../types/Music'
import type { Album } from '../types/Album'
import {
    computeArtistId,
    isCompilationArtistName,
    isUnknownArtistName,
    normalizeArtistKey,
    parseArtistMetadata,
    splitArtistNames,
} from './artistParser'

export type ArtistCoverSource = 'manual' | 'local' | 'online' | 'album_fallback' | 'none'

export interface Artist {
    artistId: string;
    name: string;
    normalizedName?: string;
    pinyin: string;
    cover?: string;
    coverSource?: ArtistCoverSource;
    fallbackAlbumId?: string;
    songCount?: number;
    albumCount?: number;
    isAlbumArtist?: boolean;
    isCompilation?: boolean;
    aliases?: string[];
    coverFetchedAt?: number;
    coverMissAt?: number;
}

export interface ArtistOverride {
    artistId: string;
    name: string;
    cover?: string;
    coverSource?: 'manual' | 'local' | 'online';
    aliases?: string[];
    coverFetchedAt?: number;
    coverMissAt?: number;
}

export interface ArtistsUtilOptions {
    artistsDir?: string;
    uploadTmpDir?: string;
    coverDir?: string;
}

export interface GetArtistsOptions {
    includeCompilation?: boolean;
    albumArtistsOnly?: boolean;
    sortBy?: 'pinyin' | 'songCount' | 'albumCount';
    q?: string;
}

export interface RebuildArtistsProgress {
    phase: 'loading' | 'aggregating' | 'building' | 'saving';
    done: number;
    total: number;
}

export interface RebuildArtistsOptions {
    dirArtistCovers?: Map<string, string>;
    pruneOrphans?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: RebuildArtistsProgress) => void;
    onLog?: (level: 'info' | 'warn' | 'error', message: string, filePath?: string) => void;
}

const ALBUM_FALLBACK_COVER_RE = /^album_([a-f0-9]{16,64})\.(?:jpg|jpeg|png|webp)$/i

const fileExists = async (filePath: string): Promise<boolean> => {
    try {
        const stat = await fs.stat(filePath)
        return stat.isFile()
    } catch {
        return false
    }
}

const readDirFileSet = async (dirPath: string): Promise<Set<string>> => {
    try {
        const entries = await fs.readdir(dirPath)
        return new Set(entries)
    } catch {
        return new Set()
    }
}

export const computePinyin = (name: string): string => {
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

const makeAlbumFallbackCoverName = (albumId: string): string => `album_${albumId}.jpg`

export class ArtistsUtil {
    private artistsDir: string
    private uploadTmpDir: string
    private coverDir: string
    private storePath: string
    private overridesPath: string
    private legacyStorePath: string
    private saveTimer: NodeJS.Timeout | null = null
    private saveChain: Promise<void> = Promise.resolve()
    private dirty = false
    private overrides = new Map<string, ArtistOverride>()
    artists: Artist[] = []
    ready: Promise<void>

    constructor(options?: ArtistsUtilOptions) {
        this.artistsDir = path.resolve(options?.artistsDir ?? ARTISTS_DIR)
        this.uploadTmpDir = path.resolve(options?.uploadTmpDir ?? UPLOAD_TMP_DIR)
        this.coverDir = path.resolve(options?.coverDir ?? COVER_DIR)
        this.storePath = path.join(this.artistsDir, 'artists.json')
        this.overridesPath = path.join(this.artistsDir, 'artist_overrides.json')
        this.legacyStorePath = path.join(this.artistsDir, 'artists.txt')
        getDir(this.artistsDir)
        this.ready = this.init()
    }

    private normalizeLoadedArtist(item: any): Artist | null {
        if (!item || typeof item.name !== 'string' || !item.name.trim()) return null
        const name = item.name.trim()
        const normalizedName = typeof item.normalizedName === 'string' && item.normalizedName.trim()
            ? item.normalizedName.trim()
            : normalizeArtistKey(name)
        const artistId = typeof item.artistId === 'string' && item.artistId.trim()
            ? item.artistId.trim()
            : computeArtistId(name)
        const cover = typeof item.cover === 'string' && item.cover && item.cover !== 'undefined' && item.cover !== 'null'
            ? item.cover
            : undefined
        const coverSource: ArtistCoverSource = item.coverSource
            ? item.coverSource
            : cover
                ? (ALBUM_FALLBACK_COVER_RE.test(cover) ? 'album_fallback' : 'manual')
                : 'none'
        const aliases: string[] | undefined = Array.isArray(item.aliases)
            ? Array.from(new Set<string>(item.aliases.filter((a: unknown): a is string => typeof a === 'string' && Boolean(a.trim())).map((a: string) => a.trim())))
            : undefined

        return {
            artistId,
            name,
            normalizedName,
            pinyin: typeof item.pinyin === 'string' && item.pinyin ? item.pinyin : computePinyin(name),
            ...(cover ? { cover } : {}),
            coverSource,
            ...(typeof item.fallbackAlbumId === 'string' && item.fallbackAlbumId ? { fallbackAlbumId: item.fallbackAlbumId } : {}),
            ...(typeof item.songCount === 'number' ? { songCount: item.songCount } : {}),
            ...(typeof item.albumCount === 'number' ? { albumCount: item.albumCount } : {}),
            ...(typeof item.isAlbumArtist === 'boolean' ? { isAlbumArtist: item.isAlbumArtist } : {}),
            ...(typeof item.isCompilation === 'boolean' ? { isCompilation: item.isCompilation } : {}),
            ...(aliases && aliases.length > 0 ? { aliases } : {}),
            ...(typeof item.coverFetchedAt === 'number' ? { coverFetchedAt: item.coverFetchedAt } : {}),
            ...(typeof item.coverMissAt === 'number' ? { coverMissAt: item.coverMissAt } : {}),
        }
    }

    private async init(): Promise<void> {
        try {
            if (await fileExists(this.overridesPath)) {
                const rawOverrides = await fs.readFile(this.overridesPath, { encoding: 'utf-8' })
                const parsedOverrides = JSON.parse(rawOverrides)
                if (Array.isArray(parsedOverrides)) {
                    for (const item of parsedOverrides) {
                        if (!item || typeof item.name !== 'string' || !item.name.trim()) continue
                        const artistId = item.artistId || computeArtistId(item.name)
                        this.overrides.set(artistId, {
                            artistId,
                            name: item.name.trim(),
                            ...(item.cover ? { cover: item.cover } : {}),
                            ...(item.coverSource ? { coverSource: item.coverSource } : {}),
                            ...(Array.isArray(item.aliases) && item.aliases.length > 0 ? { aliases: item.aliases } : {}),
                            ...(typeof item.coverFetchedAt === 'number' ? { coverFetchedAt: item.coverFetchedAt } : {}),
                            ...(typeof item.coverMissAt === 'number' ? { coverMissAt: item.coverMissAt } : {}),
                        })
                    }
                }
            }

            if (await fileExists(this.storePath)) {
                const raw = await fs.readFile(this.storePath, { encoding: 'utf-8' })
                const parsed = JSON.parse(raw)
                if (Array.isArray(parsed)) {
                    this.artists = parsed
                        .map(item => this.normalizeLoadedArtist(item))
                        .filter((item): item is Artist => item !== null)

                    // Seed overrides from existing manual/online/local covers if overrides file wasn't created yet
                    for (const artist of this.artists) {
                        if (
                            !this.overrides.has(artist.artistId) &&
                            ((artist.cover && artist.coverSource && artist.coverSource !== 'album_fallback' && artist.coverSource !== 'none') ||
                                (artist.aliases && artist.aliases.length > 0))
                        ) {
                            this.overrides.set(artist.artistId, {
                                artistId: artist.artistId,
                                name: artist.name,
                                ...(artist.cover && artist.coverSource && artist.coverSource !== 'album_fallback' && artist.coverSource !== 'none'
                                    ? { cover: artist.cover, coverSource: artist.coverSource }
                                    : {}),
                                ...(artist.aliases && artist.aliases.length > 0 ? { aliases: artist.aliases } : {}),
                                ...(artist.coverFetchedAt ? { coverFetchedAt: artist.coverFetchedAt } : {}),
                                ...(artist.coverMissAt ? { coverMissAt: artist.coverMissAt } : {}),
                            })
                        }
                    }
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
                            const artist: Artist = {
                                artistId: computeArtistId(name),
                                name,
                                normalizedName: normalizeArtistKey(name),
                                pinyin: rawPinyin && rawPinyin !== 'undefined' ? rawPinyin : computePinyin(name),
                                ...(cover ? { cover, coverSource: 'manual' as const } : { coverSource: 'none' as const }),
                            }
                            if (cover) {
                                this.overrides.set(artist.artistId, {
                                    artistId: artist.artistId,
                                    name,
                                    cover,
                                    coverSource: 'manual',
                                })
                            }
                            return artist
                        })
                        .filter((item): item is Artist => item !== null)
                    await this.persistNow()
                }
            }
        } catch (err) {
            console.warn('[artists] failed to load artist store:', err)
        }
    }

    getAliasMap(): Map<string, string> {
        const aliasMap = new Map<string, string>()
        for (const override of this.overrides.values()) {
            if (!override.aliases) continue
            for (const alias of override.aliases) {
                const key = normalizeArtistKey(alias)
                if (key) {
                    aliasMap.set(key, override.name)
                }
            }
        }
        return aliasMap
    }

    async getArtists(options?: GetArtistsOptions): Promise<Artist[]> {
        await this.ready
        let list = this.artists.slice()

        if (!options?.includeCompilation) {
            list = list.filter(a => !a.isCompilation && !isCompilationArtistName(a.name) && !isUnknownArtistName(a.name))
        }
        if (options?.albumArtistsOnly) {
            list = list.filter(a => a.isAlbumArtist)
        }
        if (options?.q && options.q.trim()) {
            const lower = options.q.trim().toLowerCase()
            list = list.filter(a =>
                a.name.toLowerCase().includes(lower) ||
                (a.pinyin || '').toLowerCase().includes(lower) ||
                (a.aliases || []).some(al => al.toLowerCase().includes(lower)),
            )
        }

        if (options?.sortBy === 'songCount') {
            list.sort((a, b) => (b.songCount ?? 0) - (a.songCount ?? 0) || (a.pinyin || a.name).localeCompare(b.pinyin || b.name))
        } else if (options?.sortBy === 'albumCount') {
            list.sort((a, b) => (b.albumCount ?? 0) - (a.albumCount ?? 0) || (b.songCount ?? 0) - (a.songCount ?? 0) || (a.pinyin || a.name).localeCompare(b.pinyin || b.name))
        } else if (options?.sortBy === 'pinyin') {
            list.sort((a, b) => (a.pinyin || a.name || '').localeCompare(b.pinyin || b.name || ''))
        }

        return list
    }

    async getArtistByIdOrName(idOrName: string): Promise<Artist | null> {
        await this.ready
        if (!idOrName) return null
        const decoded = safeDecode(idOrName).trim()
        const byId = this.artists.find(a => a.artistId === decoded)
        if (byId) return byId
        const key = normalizeArtistKey(decoded)
        return this.artists.find(a => a.name === decoded || normalizeArtistKey(a.name) === key) || null
    }

    async getArtistDetail(idOrName: string): Promise<{
        artist: Artist;
        albums: Album[];
        songs: Music[];
        appearedSongs: Music[];
    } | null> {
        await this.ready
        const artist = await this.getArtistByIdOrName(idOrName)
        if (!artist) return null

        const aliasMap = this.getAliasMap()
        const [allMusic, allAlbums] = await Promise.all([
            libraryModel.getMusicList(0, 100_000),
            albumModel.getAlbumListBy({}, { pageNum: 0, limit: 100_000 }),
        ])

        const targetId = artist.artistId
        const ownedAlbumIds = new Set<string>()
        const albums: Album[] = []

        for (const alb of allAlbums) {
            if (alb.isCompilation || isCompilationArtistName(alb.artist || '')) continue
            const names = splitArtistNames(alb.albumArtist || alb.artist, { aliases: aliasMap })
            if (names.some(n => computeArtistId(n) === targetId)) {
                ownedAlbumIds.add(alb.albumId)
                albums.push(excludeProps(alb, ['_id']))
            }
        }

        albums.sort((a, b) => Number(b.year || 0) - Number(a.year || 0) || (a.name || '').localeCompare(b.name || ''))

        const songs: Music[] = []
        const appearedSongs: Music[] = []

        for (const music of allMusic) {
            let names: string[]
            if (Array.isArray(music.artists) && music.artists.length > 0) {
                names = splitArtistNames(music.artists, { aliases: aliasMap })
            } else {
                const parsed = parseArtistMetadata(
                    { artist: music.artist, albumArtist: music.albumArtist },
                    { aliases: aliasMap },
                )
                names = parsed.artistNames
            }

            if (names.some(n => computeArtistId(n) === targetId)) {
                const safeSong = excludeProps(music, ['path', '_id'])
                songs.push(safeSong)
                if (!music.albumId || !ownedAlbumIds.has(music.albumId)) {
                    appearedSongs.push(safeSong)
                }
            }
        }

        songs.sort((a, b) => {
            const albumCmp = (a.album || '').localeCompare(b.album || '')
            if (albumCmp !== 0) return albumCmp
            const trackDiff = (Number(a.trackNumber) || 9999) - (Number(b.trackNumber) || 9999)
            if (trackDiff !== 0) return trackDiff
            return (a.title || '').localeCompare(b.title || '')
        })

        return {
            artist,
            albums,
            songs,
            appearedSongs,
        }
    }

    async getCover(coverName?: string) {
        await this.ready
        if (!coverName || coverName === 'undefined' || coverName === 'null') {
            return null
        }

        const decoded = safeDecode(coverName)
        const baseName = path.basename(decoded)

        // Support album fallback cover: album_<albumId>.jpg -> COVER_DIR/<albumId>.jpg
        const albumFallbackMatch = ALBUM_FALLBACK_COVER_RE.exec(baseName)
        if (albumFallbackMatch) {
            const albumId = albumFallbackMatch[1]
            const albumCoverPath = path.resolve(this.coverDir, `${albumId}.jpg`)
            if (isPathInsideDir(this.coverDir, albumCoverPath) && await fileExists(albumCoverPath)) {
                return createReadStream(albumCoverPath)
            }
            return null
        }

        const candidates = Array.from(new Set([
            path.basename(coverName),
            baseName,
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
        const aliasMap = this.getAliasMap()
        const splitNames = splitArtistNames(name, { aliases: aliasMap })
        const targets = splitNames.length > 0 ? splitNames : []

        let changed = false
        for (const target of targets) {
            const artistId = computeArtistId(target)
            if (this.artists.some(artist => artist.artistId === artistId || artist.name === target)) {
                continue
            }
            const override = this.overrides.get(artistId)
            this.artists.push({
                artistId,
                name: override?.name || target,
                normalizedName: normalizeArtistKey(override?.name || target),
                pinyin: computePinyin(override?.name || target),
                ...(override?.cover ? { cover: override.cover, coverSource: override.coverSource || 'manual' } : { coverSource: 'none' }),
                ...(override?.aliases ? { aliases: override.aliases } : {}),
            })
            changed = true
        }

        if (changed) {
            this.dirty = true
            if (!options?.deferSave) {
                this.scheduleSave()
            }
        }
    }

    async flush(): Promise<void> {
        await this.ready
        if (this.dirty || this.saveTimer) {
            await this.persistNow()
        }
    }

    async setArtistCoverFromBuffer(params: {
        artistIdOrName: string;
        buffer: Buffer;
        ext?: string;
        source: 'local' | 'online';
    }): Promise<boolean> {
        await this.ready
        const ext = (params.ext || '.jpg').toLowerCase()
        if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) return false

        const index = this.artists.findIndex(
            a => a.artistId === params.artistIdOrName || a.name === params.artistIdOrName,
        )
        if (index < 0) return false
        const target = this.artists[index]
        if (target.coverSource === 'manual') {
            return false
        }

        const safeHash = crypto.createHash('md5').update(target.artistId || target.name).digest('hex')
        const savedCoverName = `${safeHash}${ext}`
        const coverPath = path.resolve(this.artistsDir, savedCoverName)
        if (!isPathInsideDir(this.artistsDir, coverPath)) return false

        getDir(this.artistsDir)
        const tmpPath = `${coverPath}.${process.pid}.${Date.now()}.tmp`
        try {
            await fs.writeFile(tmpPath, params.buffer)
            await fs.rename(tmpPath, coverPath)
        } catch {
            try { await fs.unlink(tmpPath) } catch { /* ignore */ }
            return false
        }

        const now = Date.now()
        this.artists[index] = {
            ...target,
            cover: savedCoverName,
            coverSource: params.source,
            coverFetchedAt: now,
            coverMissAt: undefined,
        }

        const prevOverride = this.overrides.get(target.artistId)
        this.overrides.set(target.artistId, {
            artistId: target.artistId,
            name: target.name,
            ...(prevOverride?.aliases ? { aliases: prevOverride.aliases } : {}),
            cover: savedCoverName,
            coverSource: params.source,
            coverFetchedAt: now,
        })

        await this.persistNow()
        return true
    }

    async markCoverMiss(artistId: string): Promise<void> {
        await this.ready
        const now = Date.now()
        const index = this.artists.findIndex(a => a.artistId === artistId)
        if (index >= 0) {
            this.artists[index] = {
                ...this.artists[index],
                coverMissAt: now,
            }
        }
        const prev = this.overrides.get(artistId)
        if (prev) {
            this.overrides.set(artistId, { ...prev, coverMissAt: now })
        } else if (index >= 0) {
            this.overrides.set(artistId, {
                artistId,
                name: this.artists[index].name,
                coverMissAt: now,
            })
        }
        this.dirty = true
        this.scheduleSave()
    }

    async updateArtist({ name, artistId, covername }: { name?: string; artistId?: string; covername?: string }): Promise<boolean> {
        await this.ready
        if ((!name && !artistId) || !covername || typeof covername !== 'string') {
            return false
        }
        if (path.basename(covername) !== covername) {
            return false
        }

        const ext = path.extname(covername).toLowerCase()
        if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
            return false
        }

        const index = this.artists.findIndex(artist =>
            (artistId && artist.artistId === artistId) ||
            (name && (artist.name === name || artist.artistId === name)),
        )
        if (index < 0) {
            return false
        }
        const target = this.artists[index]

        const coverTmpPath = path.resolve(this.uploadTmpDir, covername)
        if (!isPathInsideDir(this.uploadTmpDir, coverTmpPath)) {
            return false
        }
        if (!(await fileExists(coverTmpPath))) {
            return false
        }

        const safeHash = crypto.createHash('md5').update(target.name).digest('hex')
        const savedCoverName = `${safeHash}${ext}`
        const coverPath = path.resolve(this.artistsDir, savedCoverName)
        if (!isPathInsideDir(this.artistsDir, coverPath)) {
            return false
        }

        getDir(this.artistsDir)
        await fs.rename(coverTmpPath, coverPath)

        const prevCover = target.cover
        if (
            prevCover &&
            prevCover !== savedCoverName &&
            prevCover !== 'undefined' &&
            !ALBUM_FALLBACK_COVER_RE.test(prevCover)
        ) {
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
            ...target,
            cover: savedCoverName,
            coverSource: 'manual',
            coverFetchedAt: Date.now(),
            coverMissAt: undefined,
        }

        const prevOverride = this.overrides.get(target.artistId)
        this.overrides.set(target.artistId, {
            artistId: target.artistId,
            name: target.name,
            ...(prevOverride?.aliases ? { aliases: prevOverride.aliases } : {}),
            cover: savedCoverName,
            coverSource: 'manual',
            coverFetchedAt: Date.now(),
        })

        await this.persistNow()
        return true
    }

    async deleteArtist({ name, artistId }: { name?: string; artistId?: string }): Promise<boolean> {
        await this.ready
        if (!name && !artistId) return false
        const prevLen = this.artists.length
        this.artists = this.artists.filter(artist => {
            if (artistId && artist.artistId === artistId) return false
            if (name && (artist.name === name || artist.artistId === name)) return false
            return true
        })
        if (this.artists.length !== prevLen) {
            await this.persistNow()
            return true
        }
        return false
    }

    /**
     * Rebuilds the derived artist index from libraryModel + albumModel.
     * - Splits multi-artist credits & cleans mojibake/compilation noise
     * - Preserves manual/online/local covers & aliases
     * - Assigns representative album cover fallback when no artist portrait exists
     * - Removes orphan/ghost artists with 0 songs
     */
    async rebuildFromLibrary(options?: RebuildArtistsOptions): Promise<{ total: number; pruned: number; aborted?: boolean }> {
        await this.ready
        const signal = options?.signal
        const onProgress = options?.onProgress
        const onLog = options?.onLog
        const aliasMap = this.getAliasMap()
        const prevCount = this.artists.length

        if (signal?.aborted) {
            return { total: prevCount, pruned: 0, aborted: true }
        }
        onProgress?.({ phase: 'loading', done: 0, total: 0 })

        const [allMusic, allAlbums, knownCoverFiles, knownArtistFiles] = await Promise.all([
            libraryModel.getMusicList(0, 100_000),
            albumModel.getAlbumListBy({}, { pageNum: 0, limit: 100_000 }),
            readDirFileSet(this.coverDir),
            readDirFileSet(this.artistsDir),
        ])

        if (signal?.aborted) {
            return { total: prevCount, pruned: 0, aborted: true }
        }

        const albumById = new Map(allAlbums.map(a => [a.albumId, a]))
        const albumHasCover = new Map<string, boolean>()
        for (const alb of allAlbums) {
            if (signal?.aborted) {
                return { total: prevCount, pruned: 0, aborted: true }
            }
            let hasCover = false
            if (alb.coverUrl) {
                const resolvedCover = path.resolve(alb.coverUrl)
                if (isPathInsideDir(this.coverDir, resolvedCover) && path.dirname(resolvedCover) === this.coverDir) {
                    hasCover = knownCoverFiles.has(path.basename(resolvedCover))
                } else {
                    hasCover = await fileExists(alb.coverUrl)
                }
            }
            if (!hasCover && alb.albumId) {
                hasCover = knownCoverFiles.has(`${alb.albumId}.jpg`)
            }
            albumHasCover.set(alb.albumId, hasCover)
        }

        interface AggArtist {
            artistId: string;
            name: string;
            songIds: Set<string>;
            primaryAlbumIds: Set<string>;
            allAlbumIds: Set<string>;
            albumTrackCounts: Map<string, number>;
            parentDirs: Map<string, number>;
        }

        const aggMap = new Map<string, AggArtist>()

        const ensureAgg = (rawName: string): AggArtist => {
            const mapped = aliasMap.get(normalizeArtistKey(rawName)) || rawName
            const artistId = computeArtistId(mapped)
            let entry = aggMap.get(artistId)
            if (!entry) {
                const override = this.overrides.get(artistId)
                entry = {
                    artistId,
                    name: override?.name || mapped,
                    songIds: new Set(),
                    primaryAlbumIds: new Set(),
                    allAlbumIds: new Set(),
                    albumTrackCounts: new Map(),
                    parentDirs: new Map(),
                }
                aggMap.set(artistId, entry)
            }
            return entry
        }

        onLog?.('info', `已读取 ${allMusic.length} 首曲目与 ${allAlbums.length} 张专辑，开始聚合歌手`)
        onProgress?.({ phase: 'aggregating', done: 0, total: allMusic.length })

        for (let i = 0; i < allMusic.length; i++) {
            if (signal?.aborted) {
                return { total: prevCount, pruned: 0, aborted: true }
            }
            const music = allMusic[i]
            let names: string[]
            if (Array.isArray(music.artists) && music.artists.length > 0) {
                names = splitArtistNames(music.artists, { aliases: aliasMap })
            } else {
                const parsed = parseArtistMetadata(
                    { artist: music.artist, albumArtist: music.albumArtist },
                    { aliases: aliasMap },
                )
                names = parsed.artistNames
            }

            const albumDir = music.path ? path.dirname(music.path) : ''
            const parentDir = albumDir ? path.dirname(albumDir) : ''

            for (const name of names) {
                const agg = ensureAgg(name)
                agg.songIds.add(music.id)
                if (music.albumId) {
                    agg.allAlbumIds.add(music.albumId)
                    agg.albumTrackCounts.set(music.albumId, (agg.albumTrackCounts.get(music.albumId) || 0) + 1)
                }
                if (parentDir) {
                    agg.parentDirs.set(parentDir, (agg.parentDirs.get(parentDir) || 0) + 1)
                }
            }
            if ((i + 1) % 200 === 0 || i + 1 === allMusic.length) {
                onProgress?.({ phase: 'aggregating', done: i + 1, total: allMusic.length })
            }
        }

        // Link album-artist ownership
        for (const alb of allAlbums) {
            if (signal?.aborted) {
                return { total: prevCount, pruned: 0, aborted: true }
            }
            if (alb.isCompilation || isCompilationArtistName(alb.artist || '')) continue
            const names = splitArtistNames(alb.albumArtist || alb.artist, { aliases: aliasMap })
            for (const name of names) {
                const artistId = computeArtistId(name)
                const agg = aggMap.get(artistId)
                if (agg) {
                    agg.primaryAlbumIds.add(alb.albumId)
                }
            }
        }

        const dirArtistCovers = options?.dirArtistCovers
        const nextArtists: Artist[] = []
        const artistTotal = aggMap.size
        onProgress?.({ phase: 'building', done: 0, total: artistTotal })

        let builtCount = 0
        for (const agg of aggMap.values()) {
            if (signal?.aborted) {
                return { total: prevCount, pruned: 0, aborted: true }
            }
            const override = this.overrides.get(agg.artistId)
            let cover: string | undefined
            let coverSource: ArtistCoverSource = 'none'
            let coverFetchedAt = override?.coverFetchedAt
            let coverMissAt = override?.coverMissAt

            // P1 & P3: Preserve existing manual / online / local cover if file still exists
            if (override?.cover && override.coverSource) {
                const coverBaseName = path.basename(override.cover)
                const candidatePath = path.resolve(this.artistsDir, coverBaseName)
                if (isPathInsideDir(this.artistsDir, candidatePath) && knownArtistFiles.has(coverBaseName)) {
                    cover = override.cover
                    coverSource = override.coverSource
                }
            }

            // P2: Local artist directory cover (artist.jpg / artist.png)
            if (!cover && dirArtistCovers && dirArtistCovers.size > 0 && agg.parentDirs.size > 0) {
                const sortedDirs = Array.from(agg.parentDirs.entries()).sort((a, b) => b[1] - a[1])
                for (const [dir] of sortedDirs) {
                    const localCoverPath = dirArtistCovers.get(dir)
                    if (!localCoverPath) continue
                    try {
                        const buf = await fs.readFile(localCoverPath)
                        const ext = path.extname(localCoverPath).toLowerCase() || '.jpg'
                        if (ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
                            const safeHash = crypto.createHash('md5').update(agg.artistId).digest('hex')
                            const savedName = `${safeHash}${ext}`
                            const destPath = path.resolve(this.artistsDir, savedName)
                            if (isPathInsideDir(this.artistsDir, destPath)) {
                                getDir(this.artistsDir)
                                await fs.writeFile(destPath, buf)
                                cover = savedName
                                coverSource = 'local'
                                coverFetchedAt = Date.now()
                                this.overrides.set(agg.artistId, {
                                    artistId: agg.artistId,
                                    name: agg.name,
                                    ...(override?.aliases ? { aliases: override.aliases } : {}),
                                    cover: savedName,
                                    coverSource: 'local',
                                    coverFetchedAt,
                                })
                                break
                            }
                        }
                    } catch {
                        // ignore unreadable local artist cover
                    }
                }
            }

            // Pick best fallback album with cover (prefer primary album with cover, then most tracks)
            const candidateAlbums = Array.from(agg.allAlbumIds)
                .filter(id => albumHasCover.get(id))
                .sort((a, b) => {
                    const aPrimary = agg.primaryAlbumIds.has(a) ? 1 : 0
                    const bPrimary = agg.primaryAlbumIds.has(b) ? 1 : 0
                    if (aPrimary !== bPrimary) return bPrimary - aPrimary
                    const aCount = agg.albumTrackCounts.get(a) || 0
                    const bCount = agg.albumTrackCounts.get(b) || 0
                    if (aCount !== bCount) return bCount - aCount
                    const aYear = Number(albumById.get(a)?.year || 0)
                    const bYear = Number(albumById.get(b)?.year || 0)
                    return bYear - aYear
                })
            const fallbackAlbumId = candidateAlbums[0]

            // P4: Album cover fallback when no artist portrait exists
            if (!cover && fallbackAlbumId) {
                cover = makeAlbumFallbackCoverName(fallbackAlbumId)
                coverSource = 'album_fallback'
            }

            nextArtists.push({
                artistId: agg.artistId,
                name: agg.name,
                normalizedName: normalizeArtistKey(agg.name),
                pinyin: computePinyin(agg.name),
                ...(cover ? { cover } : {}),
                coverSource,
                ...(fallbackAlbumId ? { fallbackAlbumId } : {}),
                songCount: agg.songIds.size,
                albumCount: agg.primaryAlbumIds.size,
                isAlbumArtist: agg.primaryAlbumIds.size > 0,
                isCompilation: false,
                ...(override?.aliases && override.aliases.length > 0 ? { aliases: override.aliases } : {}),
                ...(coverFetchedAt ? { coverFetchedAt } : {}),
                ...(coverMissAt ? { coverMissAt } : {}),
            })

            builtCount++
            if (builtCount % 50 === 0 || builtCount === artistTotal) {
                onProgress?.({ phase: 'building', done: builtCount, total: artistTotal })
            }
        }

        if (signal?.aborted) {
            return { total: prevCount, pruned: 0, aborted: true }
        }

        onProgress?.({ phase: 'saving', done: artistTotal, total: artistTotal })
        nextArtists.sort((a, b) => (a.pinyin || a.name).localeCompare(b.pinyin || b.name))
        this.artists = nextArtists
        await this.persistNow()

        return {
            total: nextArtists.length,
            pruned: Math.max(0, prevCount - nextArtists.length),
        }
    }

    async scan(options?: RebuildArtistsOptions) {
        return this.rebuildFromLibrary(options)
    }

    async mergeArtists(params: {
        sourceIdOrName: string;
        targetIdOrName: string;
    }): Promise<{ status: boolean; target?: Artist; error?: string }> {
        await this.ready
        const source = await this.getArtistByIdOrName(params.sourceIdOrName)
        const target = await this.getArtistByIdOrName(params.targetIdOrName)
        if (!source) return { status: false, error: 'source artist not found' }
        if (!target) return { status: false, error: 'target artist not found' }
        if (source.artistId === target.artistId) {
            return { status: false, error: 'cannot merge an artist into itself' }
        }

        const targetOverride = this.overrides.get(target.artistId)
        const sourceOverride = this.overrides.get(source.artistId)

        const mergedAliases = new Set<string>(targetOverride?.aliases || target.aliases || [])
        mergedAliases.add(source.name)
        for (const al of (sourceOverride?.aliases || source.aliases || [])) {
            if (normalizeArtistKey(al) !== normalizeArtistKey(target.name)) {
                mergedAliases.add(al)
            }
        }
        mergedAliases.delete(target.name)

        const nextOverride: ArtistOverride = {
            artistId: target.artistId,
            name: target.name,
            aliases: Array.from(mergedAliases),
            ...(targetOverride?.cover ? { cover: targetOverride.cover, coverSource: targetOverride.coverSource } : {}),
            ...(targetOverride?.coverFetchedAt ? { coverFetchedAt: targetOverride.coverFetchedAt } : {}),
        }

        // Inherit source's manual cover if target has no manual/local/online cover
        if (!nextOverride.cover && sourceOverride?.cover && sourceOverride.coverSource) {
            nextOverride.cover = sourceOverride.cover
            nextOverride.coverSource = sourceOverride.coverSource
            nextOverride.coverFetchedAt = sourceOverride.coverFetchedAt
        }

        this.overrides.set(target.artistId, nextOverride)
        this.overrides.delete(source.artistId)

        await this.rebuildFromLibrary()
        const refreshedTarget = await this.getArtistByIdOrName(target.artistId)
        return { status: true, target: refreshedTarget || target }
    }

    async getAbnormalTracks(limit = 100): Promise<{ total: number; items: Music[] }> {
        const allMusic = await libraryModel.getMusicList(0, 100_000)
        const abnormal = allMusic.filter(m =>
            (Array.isArray(m.metaIssues) && m.metaIssues.length > 0) ||
            !m.artist ||
            !m.artist.trim(),
        )
        return {
            total: abnormal.length,
            items: abnormal.slice(0, Math.max(1, Math.min(500, limit))).map(m => excludeProps(m, ['path', '_id'])),
        }
    }

    private async persistNow(): Promise<void> {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer)
            this.saveTimer = null
        }
        this.dirty = false
        const writeTask = async () => {
            getDir(this.artistsDir)
            const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
            const tmpStorePath = `${this.storePath}.${suffix}`
            const tmpOverridesPath = `${this.overridesPath}.${suffix}`
            const payload = JSON.stringify(this.artists, null, 2)
            const overridesPayload = JSON.stringify(Array.from(this.overrides.values()), null, 2)
            try {
                await fs.writeFile(tmpStorePath, payload, { encoding: 'utf-8' })
                await fs.rename(tmpStorePath, this.storePath)
                await fs.writeFile(tmpOverridesPath, overridesPayload, { encoding: 'utf-8' })
                await fs.rename(tmpOverridesPath, this.overridesPath)
            } catch (err) {
                try { await fs.unlink(tmpStorePath) } catch { /* ignore */ }
                try { await fs.unlink(tmpOverridesPath) } catch { /* ignore */ }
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
