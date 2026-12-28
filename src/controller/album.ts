import { createReadStream } from 'fs'
import fs from 'fs/promises'
import path from 'path'
import { DEFAULT_LIMIT } from '../shareCommon/consts'
import { albumModel, AlbumModel } from '../model/albumModel'
import { libraryModel } from '../model/libraryModel'
import { Music } from '../types/Music'
import type { Album as IAlbum, AlbumCoverSource, AlbumSort } from '../types/Album'
import { genAlbumInfo, resolveAlbumArtistSummary } from '../utils/album'
import { genCoverInfo, saveCoverFile, writeAlbumDirCover } from '../utils/cover'
import { getFileId } from '../utils/file'
import { UPLOAD_TMP_DIR } from '../utils/path'
import { getMusicTimestamp } from '../utils/pinyin'
import { escapeRegExp, isPathInsideDir, sanitizeSearchQuery } from '../utils/security'
import { detectImageExtension, type ValidImageExt } from '../utils/coverProviderShared'
import { ALLOWED_IMAGE_EXTENSIONS } from '../utils/uploadUtil'
import type { TaskError } from '../types/libraryTask'

const MAX_COVER_CACHE = 300
const MAX_REBUILD_ERRORS = 50

export interface RebuildAlbumsProgress {
    phase: 'collecting' | 'rebuilding' | 'cleanup';
    done: number;
    total: number;
}

export interface RebuildAlbumsOptions {
    signal?: AbortSignal;
    onProgress?: (progress: RebuildAlbumsProgress) => void;
    onLog?: (level: 'info' | 'warn' | 'error', message: string, filePath?: string) => void;
}

export interface RebuildAlbumsResult {
    skipped: boolean;
    reason?: string;
    aborted?: boolean;
    count?: number;
    deleteAlbumsCount?: number;
    errors?: TaskError[];
}

export class Album {
    private model: AlbumModel
    private album2Cover = new Map<string, string>()
    private isRebuilding = false

    constructor(model: AlbumModel = albumModel) {
        this.model = model
    }

    private setCachedCover(albumId: string, coverUrl?: string) {
        if (!coverUrl) {
            this.album2Cover.delete(albumId)
            return
        }
        if (this.album2Cover.has(albumId)) {
            this.album2Cover.delete(albumId)
        }
        this.album2Cover.set(albumId, coverUrl)
        while (this.album2Cover.size > MAX_COVER_CACHE) {
            const oldestKey = this.album2Cover.keys().next().value
            if (oldestKey === undefined) break
            this.album2Cover.delete(oldestKey)
        }
    }

    async getCoverPath(albumId: string): Promise<string | null> {
        let coverUrl = this.album2Cover.get(albumId)
        if (!coverUrl) {
            const found = await this.model.getAlbum(albumId)
            if (found?.coverUrl) {
                coverUrl = found.coverUrl
                this.setCachedCover(albumId, coverUrl)
            }
        } else {
            this.setCachedCover(albumId, coverUrl)
        }
        if (coverUrl) {
            try {
                const stat = await fs.stat(coverUrl)
                if (stat.isFile()) {
                    return coverUrl
                }
            } catch {
                this.album2Cover.delete(albumId)
            }
        }
        return null
    }

    async getCover(albumId: string) {
        const coverPath = await this.getCoverPath(albumId)
        return coverPath ? createReadStream(coverPath) : null
    }

    async getAlbum(albumId: string, config: { needSongs?: boolean } = {}) {
        return this.model.getAlbum(albumId, config)
    }

    async getAllAlbums() {
        return this.model.getAllAlbums()
    }

    async markCoverMiss(albumId: string) {
        return this.model.updateAlbumCoverMeta(albumId, { coverMissAt: Date.now() })
    }

    async applyCoverFromBuffer(params: {
        albumId: string;
        buffer: Buffer;
        ext?: ValidImageExt;
        source: AlbumCoverSource;
        overwriteDir?: boolean;
    }): Promise<IAlbum | null> {
        const { albumId, buffer, source } = params
        if (!albumId || !buffer || buffer.length === 0) return null
        const existing = await this.model.getAlbum(albumId, { needSongs: true })
        if (!existing) return null
        if (existing.coverSource === 'manual' && source !== 'manual') {
            return null
        }

        const ext = params.ext || detectImageExtension(buffer) || '.jpg'
        const savedPath = await saveCoverFile(buffer, albumId, { overwrite: true })
        if (!savedPath) return null

        const coverId = await getFileId(buffer)
        const now = Date.now()

        const firstTrackPath = existing.songs?.find(s => Boolean(s?.path))?.path
        if (firstTrackPath) {
            const albumDir = path.dirname(firstTrackPath)
            await writeAlbumDirCover(albumDir, buffer, ext, {
                overwrite: params.overwriteDir ?? (source === 'manual'),
            })
        }

        const updated = await this.model.updateAlbumCoverMeta(albumId, {
            coverId,
            coverUrl: savedPath,
            coverSource: source,
            coverFetchedAt: now,
            coverMissAt: null,
        })
        if (updated) {
            this.album2Cover.delete(albumId)
        }
        return updated
    }

    async applyCoverFromUpload(albumId: string, covername: string): Promise<IAlbum | null> {
        if (!albumId || !covername || path.basename(covername) !== covername) return null
        const ext = path.extname(covername).toLowerCase()
        if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) return null

        const coverTmpPath = path.resolve(UPLOAD_TMP_DIR, covername)
        if (!isPathInsideDir(UPLOAD_TMP_DIR, coverTmpPath)) return null

        let buffer: Buffer
        try {
            buffer = await fs.readFile(coverTmpPath)
        } catch {
            return null
        }
        const detectedExt = detectImageExtension(buffer)
        if (!detectedExt) return null

        const updated = await this.applyCoverFromBuffer({
            albumId,
            buffer,
            ext: detectedExt,
            source: 'manual',
            overwriteDir: true,
        })
        if (updated) {
            try {
                await fs.unlink(coverTmpPath)
            } catch {}
        }
        return updated
    }

    async getAlbumList({ pageNum = 0, artist, name, needSongs, limit = DEFAULT_LIMIT, sort = 'default' }: {
        pageNum?: number;
        name?: string;
        artist?: string;
        needSongs?: boolean;
        limit?: number;
        sort?: AlbumSort;
    }) {
        const condition: Record<string, any> = {}
        const safeArtist = sanitizeSearchQuery(artist)
        const safeName = sanitizeSearchQuery(name)
        if (safeArtist) {
            condition.artist = { $regex: new RegExp(escapeRegExp(safeArtist), 'i') }
        }
        if (safeName) {
            condition.name = { $regex: new RegExp(escapeRegExp(safeName), 'i') }
        }
        const albums = await this.model.getAlbumListBy(condition, { pageNum, limit, sort })
        if (needSongs) {
            return await Promise.all(albums.map(async item => ({
                ...item,
                songs: await libraryModel.getMusicListBy({ ids: item.musicIds })
            })))
        }
        return albums
    }

    async searchAlbums(keyword: string, pageNum = 0, limit = DEFAULT_LIMIT, sort: AlbumSort = 'default') {
        const safeKeyword = sanitizeSearchQuery(keyword)
        if (!safeKeyword) {
            return []
        }
        const regex = new RegExp(escapeRegExp(safeKeyword), 'i')
        return this.model.getAlbumListBy(
            {
                $or: [
                    { name: { $regex: regex } },
                    { artist: { $regex: regex } },
                    { albumArtist: { $regex: regex } },
                ],
            },
            { pageNum, limit, sort },
        )
    }

    async updateAlbumBy({ music, album, skipCoverExtract }: {
        music?: Music;
        album?: IAlbum;
        skipCoverExtract?: boolean;
    }) {
        let hasUpdate = false
        let albumInfo: IAlbum | null = null
        let musicId: string | undefined

        if (music) {
            albumInfo = genAlbumInfo(music)
            if (music.coverId && music.coverUrl) {
                albumInfo.coverId = music.coverId
                albumInfo.coverUrl = music.coverUrl
            } else if (!skipCoverExtract && !albumInfo.coverId) {
                const { coverId, coverUrl } = await genCoverInfo({ music })
                if (coverId) albumInfo.coverId = coverId
                if (coverUrl) albumInfo.coverUrl = coverUrl
            } else if (music.coverUrl) {
                albumInfo.coverUrl = music.coverUrl
            }
            musicId = music.id
        } else if (album) {
            albumInfo = album
        }

        if (albumInfo) {
            hasUpdate = await this.model.updateAlbum({ albumInfo, musicId })
            if (hasUpdate) {
                this.album2Cover.delete(albumInfo.albumId)
            }
        }

        return hasUpdate ? albumInfo : null
    }

    async updateAlbumsBatch(items: Array<{ music: Music }>, musicDir?: string): Promise<Map<string, IAlbum>> {
        const aggregated = new Map<string, { albumInfo: IAlbum; musicIds: Set<string>; tracks: Music[] }>()

        for (const { music } of items) {
            const info = genAlbumInfo(music, musicDir)
            if (music.coverId) info.coverId = music.coverId
            if (music.coverUrl) info.coverUrl = music.coverUrl

            const existing = aggregated.get(info.albumId)
            if (!existing) {
                aggregated.set(info.albumId, {
                    albumInfo: info,
                    musicIds: new Set(music.id ? [music.id] : []),
                    tracks: [music],
                })
                continue
            }

            if (music.id) {
                existing.musicIds.add(music.id)
            }
            existing.tracks.push(music)
            const cur = existing.albumInfo
            if (info.name && (!cur.name || (cur.name.includes('未知专辑') && !info.name.includes('未知专辑')))) {
                cur.name = info.name
            }
            if (!cur.artist && info.artist) cur.artist = info.artist
            if (!cur.year && info.year) cur.year = info.year
            if (!cur.coverId && info.coverId) cur.coverId = info.coverId
            if (!cur.coverUrl && info.coverUrl) cur.coverUrl = info.coverUrl
        }

        const entries = Array.from(aggregated.values()).map(({ albumInfo, musicIds, tracks }) => {
            const summary = resolveAlbumArtistSummary(tracks)
            let latestTrackTs = 0
            for (const track of tracks) {
                const ts = getMusicTimestamp(track)
                if (ts > latestTrackTs) {
                    latestTrackTs = ts
                }
            }
            const nextAlbumInfo: IAlbum = {
                ...albumInfo,
                artist: summary.artist || albumInfo.artist,
                ...(summary.albumArtist ? { albumArtist: summary.albumArtist } : {}),
                ...(latestTrackTs > 0 ? { addedAt: latestTrackTs } : {}),
                artistIds: summary.artistIds,
                isCompilation: summary.isCompilation,
                musicIds: Array.from(musicIds),
            }
            return {
                albumInfo: nextAlbumInfo,
                musicIds: Array.from(musicIds),
            }
        })

        if (entries.length > 0) {
            await this.model.bulkUpdateAlbums(entries)
            for (const { albumInfo } of entries) {
                this.album2Cover.delete(albumInfo.albumId)
            }
        }

        const result = new Map<string, IAlbum>()
        for (const [albumId, { albumInfo }] of aggregated.entries()) {
            result.set(albumId, albumInfo)
        }
        return result
    }

    async deleteAlbum(albumId: string) {
        const deleted = await this.model.deleteAlbum(albumId)
        if (deleted) {
            this.album2Cover.delete(albumId)
        }
        return deleted
    }

    private async snapshotAllTrackIdsBeforeDeletion(
        batchLimit: number,
        signal?: AbortSignal,
        onProgress?: RebuildAlbumsOptions['onProgress'],
    ): Promise<{ allIds: string[]; aborted: boolean }> {
        const allIds: string[] = []
        const seenIds = new Set<string>()
        let page = 0
        while (true) {
            if (signal?.aborted) {
                return { allIds, aborted: true }
            }
            const musicList = await libraryModel.getMusicList(page++, batchLimit)
            for (const music of musicList) {
                if (music?.id && !seenIds.has(music.id)) {
                    seenIds.add(music.id)
                    allIds.push(music.id)
                }
            }
            onProgress?.({ phase: 'collecting', done: allIds.length, total: 0 })
            if (musicList.length < batchLimit) {
                return { allIds, aborted: false }
            }
        }
    }

    async createAlbumFromLibrary(options?: RebuildAlbumsOptions): Promise<RebuildAlbumsResult> {
        if (this.isRebuilding) {
            return { skipped: true, reason: 'already running' }
        }
        this.isRebuilding = true
        const signal = options?.signal
        const onProgress = options?.onProgress
        const onLog = options?.onLog
        const LIMIT = 100
        const start = Date.now()
        console.log('start create album from library', start)
        let count = 0
        let aborted = false
        const errors: TaskError[] = []
        const pushError = (filePath: string, error: string) => {
            if (errors.length < MAX_REBUILD_ERRORS) {
                errors.push({ path: filePath, error })
            }
        }
        try {
            const snapshot = await this.snapshotAllTrackIdsBeforeDeletion(LIMIT, signal, onProgress)
            const allIds = snapshot.allIds
            aborted = snapshot.aborted

            const total = allIds.length
            if (!aborted) {
                onLog?.('info', `已收集 ${total} 首曲目，开始重建专辑索引`)
                onProgress?.({ phase: 'rebuilding', done: 0, total })
            }

            for (let offset = 0; offset < total && !aborted; offset += LIMIT) {
                if (signal?.aborted) {
                    aborted = true
                    break
                }
                const chunkIds = allIds.slice(offset, offset + LIMIT)
                const musicList = await libraryModel.getMusicListBy({ ids: chunkIds })
                console.log(`create album from library batch ${Math.floor(offset / LIMIT) + 1}`)
                for (const music of musicList) {
                    if (signal?.aborted) {
                        aborted = true
                        break
                    }
                    try {
                        let musicExist = false
                        try {
                            musicExist = Boolean(await fs.stat(music.path))
                        } catch {
                            console.log(`${music.path} not exist anymore.`)
                        }
                        if (musicExist) {
                            const albumInfo = await this.updateAlbumBy({ music })
                            if (albumInfo) {
                                if (music.albumId !== albumInfo.albumId) {
                                    await libraryModel.updateMusic({
                                        ...music,
                                        albumId: albumInfo.albumId,
                                    })
                                }
                            } else if (music.albumId) {
                                const { albumId: _removed, ...restMusic } = music
                                await libraryModel.updateMusic(restMusic)
                            }
                        } else {
                            await Promise.all([
                                music.albumId ? this.model.removeMusicFromAlbum(music.albumId, music.id) : Promise.resolve(false),
                                libraryModel.deleteMusic(music.id, { saveToDel: false }),
                            ])
                            onLog?.('info', '移除已不存在的曲目记录', music.path)
                        }
                    } catch (err: any) {
                        const msg = err?.message || String(err)
                        pushError(music.path || music.id, msg)
                        onLog?.('error', `处理曲目失败: ${msg}`, music.path || music.id)
                    } finally {
                        count++
                        onProgress?.({ phase: 'rebuilding', done: count, total })
                    }
                }
            }

            if (aborted) {
                console.log('createAlbumFromLibrary aborted', (Date.now() - start) / 1000 + ' sec.', count, 'songs')
                return { skipped: false, aborted: true, count, deleteAlbumsCount: 0, errors }
            }

            console.log('createAlbumFromLibrary finish', (Date.now() - start) / 1000 + ' sec.', count, 'songs')
            onProgress?.({ phase: 'cleanup', done: count, total })
            const deleteAlbumsCount = await this.model.deleteEmptyAlbums()
            console.log('delete empty album finish, count:', deleteAlbumsCount, (Date.now() - start) / 1000 + ' sec.')
            return { skipped: false, aborted: false, count, deleteAlbumsCount, errors }
        } finally {
            this.isRebuilding = false
        }
    }
}

const album = new Album()
export { album }
