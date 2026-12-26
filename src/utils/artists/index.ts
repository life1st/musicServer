import path from 'path'
import { ARTISTS_DIR, COVER_DIR, UPLOAD_TMP_DIR } from '../path'
import { getDir } from '../file'
import { libraryModel } from '../../model/libraryModel'
import { albumModel } from '../../model/albumModel'
import { excludeProps } from '../obj'
import type { Music } from '../../types/Music'
import type { Album } from '../../types/Album'
import {
    computeArtistId,
    isCompilationArtistName,
    isUnknownArtistName,
    normalizeArtistKey,
    parseArtistMetadata,
    splitArtistNames,
} from '../artistParser'
import { computePinyin, safeDecode } from './helpers'
import { loadArtistStore, writeArtistStoreAtomic } from './store'
import {
    getArtistCoverStream,
    markArtistCoverMiss,
    setArtistCoverFromBuffer,
    updateArtistCover,
    type ArtistCoverContext,
} from './coverManager'
import {
    getAbnormalTracks as queryAbnormalTracks,
    rebuildArtistsFromLibrary,
} from './rebuilder'
import { writebackMergedArtistMetadata } from './mergeWriteback'
import type {
    Artist,
    ArtistDetail,
    ArtistOverride,
    ArtistsUtilOptions,
    GetArtistsOptions,
    MergeArtistsResult,
    MergeArtistsWritebackStats,
    RebuildArtistsOptions,
} from './types'

export type {
    Artist,
    ArtistCoverSource,
    ArtistDetail,
    ArtistOverride,
    ArtistsUtilOptions,
    GetArtistsOptions,
    MergeArtistsResult,
    MergeArtistsWritebackStats,
    RebuildArtistsOptions,
    RebuildArtistsProgress,
} from './types'
export { computePinyin } from './helpers'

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

    private createCoverContext(): ArtistCoverContext {
        return {
            artistsDir: this.artistsDir,
            uploadTmpDir: this.uploadTmpDir,
            coverDir: this.coverDir,
            ready: this.ready,
            artists: this.artists,
            overrides: this.overrides,
            persistNow: () => this.persistNow(),
            scheduleSave: () => this.scheduleSave(),
            markDirty: () => { this.dirty = true },
        }
    }

    private async init(): Promise<void> {
        const loaded = await loadArtistStore({
            storePath: this.storePath,
            overridesPath: this.overridesPath,
            legacyStorePath: this.legacyStorePath,
        })
        for (const [id, override] of loaded.overrides.entries()) {
            if (!this.overrides.has(id)) {
                this.overrides.set(id, override)
            }
        }
        if (loaded.loadedFromDisk) {
            this.artists = loaded.artists
        }
        if (loaded.migratedLegacy) {
            await this.persistNow()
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

    async getArtistDetail(idOrName: string): Promise<ArtistDetail | null> {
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
            const names = Array.isArray(music.artists) && music.artists.length > 0
                ? splitArtistNames(music.artists, { aliases: aliasMap })
                : parseArtistMetadata(
                    { artist: music.artist, albumArtist: music.albumArtist },
                    { aliases: aliasMap },
                ).artistNames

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

        return { artist, albums, songs, appearedSongs }
    }

    async getCover(coverName?: string) {
        return getArtistCoverStream(this.createCoverContext(), coverName)
    }

    insertArtist({ name }: { name?: string }, options?: { deferSave?: boolean }) {
        if (!name || typeof name !== 'string' || !name.trim()) return
        const aliasMap = this.getAliasMap()
        const targets = splitArtistNames(name, { aliases: aliasMap })

        let changed = false
        for (const target of targets) {
            const artistId = computeArtistId(target)
            if (this.artists.some(artist => artist.artistId === artistId || artist.name === target)) continue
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
        return setArtistCoverFromBuffer(this.createCoverContext(), params)
    }

    async markCoverMiss(artistId: string): Promise<void> {
        return markArtistCoverMiss(this.createCoverContext(), artistId)
    }

    async updateArtist(params: { name?: string; artistId?: string; covername?: string }): Promise<boolean> {
        return updateArtistCover(this.createCoverContext(), params)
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

    async rebuildFromLibrary(options?: RebuildArtistsOptions): Promise<{ total: number; pruned: number; aborted?: boolean }> {
        return rebuildArtistsFromLibrary(
            {
                artistsDir: this.artistsDir,
                coverDir: this.coverDir,
                ready: this.ready,
                getArtists: () => this.artists,
                setArtists: (next) => { this.artists = next },
                overrides: this.overrides,
                getAliasMap: () => this.getAliasMap(),
                persistNow: () => this.persistNow(),
            },
            options,
        )
    }

    async scan(options?: RebuildArtistsOptions) {
        return this.rebuildFromLibrary(options)
    }

    async mergeArtists(params: {
        sourceIdOrName: string;
        targetIdOrName: string;
        writeFileMeta?: boolean;
        onProgress?: (progress: { phase: 'writeback' | 'albums' | 'rebuilding'; done: number; total: number }) => void;
    }): Promise<MergeArtistsResult> {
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
        const sourceAliases = Array.from(new Set([
            ...(sourceOverride?.aliases || []),
            ...(source.aliases || []),
        ]))

        const mergedAliases = new Set<string>(targetOverride?.aliases || target.aliases || [])
        mergedAliases.add(source.name)
        for (const al of sourceAliases) {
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

        if (!nextOverride.cover && sourceOverride?.cover && sourceOverride.coverSource) {
            nextOverride.cover = sourceOverride.cover
            nextOverride.coverSource = sourceOverride.coverSource
            nextOverride.coverFetchedAt = sourceOverride.coverFetchedAt
        }

        this.overrides.set(target.artistId, nextOverride)
        this.overrides.delete(source.artistId)

        let writeback: MergeArtistsWritebackStats | undefined
        if (params.writeFileMeta !== false) {
            writeback = await writebackMergedArtistMetadata({
                sourceName: source.name,
                sourceAliases,
                targetName: target.name,
                aliasMap: this.getAliasMap(),
                onProgress: params.onProgress,
            })
        }

        params.onProgress?.({
            phase: 'rebuilding',
            done: writeback?.total ?? 0,
            total: writeback?.total ?? 0,
        })
        await this.rebuildFromLibrary()
        const refreshedTarget = await this.getArtistByIdOrName(target.artistId)
        return {
            status: true,
            target: refreshedTarget || target,
            ...(writeback ? { writeback } : {}),
        }
    }

    async getAbnormalTracks(limit = 100): Promise<{ total: number; items: Music[] }> {
        return queryAbnormalTracks(limit)
    }

    private async persistNow(): Promise<void> {
        if (this.saveTimer) {
            clearTimeout(this.saveTimer)
            this.saveTimer = null
        }
        this.dirty = false
        const writeTask = () => writeArtistStoreAtomic({
            artistsDir: this.artistsDir,
            storePath: this.storePath,
            overridesPath: this.overridesPath,
            artists: this.artists,
            overrides: this.overrides,
        })
        this.saveChain = this.saveChain.then(writeTask, writeTask)
        return this.saveChain
    }

    private scheduleSave() {
        if (this.saveTimer) clearTimeout(this.saveTimer)
        this.saveTimer = setTimeout(() => {
            void this.persistNow()
        }, 50)
        this.saveTimer.unref?.()
    }
}

export const artistUtil = new ArtistsUtil()
