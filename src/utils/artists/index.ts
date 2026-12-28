import path from 'path'
import { ARTISTS_DIR, COVER_DIR, UPLOAD_TMP_DIR } from '../path'
import { getDir } from '../file'
import type { Music } from '../../types/Music'
import {
    computeArtistId,
    isCompilationArtistName,
    isUnknownArtistName,
    normalizeArtistKey,
    splitArtistNames,
} from '../artistParser'
import { computePinyin, safeDecode } from './helpers'
import { loadArtistStore, writeArtistStoreAtomic } from './store'
import {
    getArtistCoverPath,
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
import {
    buildArtistDetailIndex,
    fetchArtistDetailFromIndex,
    type ArtistDetailIndexEntry,
} from './detailQuery'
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
    private detailIndex: Map<string, ArtistDetailIndexEntry> | null = null
    private detailIndexPromise: Promise<Map<string, ArtistDetailIndexEntry>> | null = null
    private detailCache = new Map<string, ArtistDetail>()
    private static readonly MAX_DETAIL_CACHE = 30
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

    private invalidateDetailCache(options?: { keepIndex?: boolean }) {
        this.detailCache.clear()
        if (!options?.keepIndex) {
            this.detailIndex = null
            this.detailIndexPromise = null
        }
    }

    private setCachedDetail(artistId: string, detail: ArtistDetail) {
        if (this.detailCache.has(artistId)) {
            this.detailCache.delete(artistId)
        }
        this.detailCache.set(artistId, detail)
        while (this.detailCache.size > ArtistsUtil.MAX_DETAIL_CACHE) {
            const oldest = this.detailCache.keys().next().value
            if (oldest === undefined) break
            this.detailCache.delete(oldest)
        }
    }

    private async ensureDetailIndex(): Promise<Map<string, ArtistDetailIndexEntry>> {
        if (this.detailIndex) return this.detailIndex
        if (!this.detailIndexPromise) {
            const pending = buildArtistDetailIndex(this.getAliasMap())
                .then(index => {
                    if (this.detailIndexPromise === pending) {
                        this.detailIndex = index
                        this.detailIndexPromise = null
                    }
                    return index
                })
                .catch(err => {
                    if (this.detailIndexPromise === pending) {
                        this.detailIndexPromise = null
                    }
                    throw err
                })
            this.detailIndexPromise = pending
        }
        return this.detailIndexPromise
    }

    async getArtistDetail(idOrName: string): Promise<ArtistDetail | null> {
        await this.ready
        const artist = await this.getArtistByIdOrName(idOrName)
        if (!artist) return null

        const cached = this.detailCache.get(artist.artistId)
        if (cached) {
            this.setCachedDetail(artist.artistId, cached)
            return cached
        }

        const index = await this.ensureDetailIndex()
        const detail = await fetchArtistDetailFromIndex(artist, index.get(artist.artistId))
        this.setCachedDetail(artist.artistId, detail)
        return detail
    }

    async getCoverPath(coverName?: string) {
        return getArtistCoverPath(this.createCoverContext(), coverName)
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
        source: 'local' | 'online' | 'manual';
    }): Promise<boolean> {
        const ok = await setArtistCoverFromBuffer(this.createCoverContext(), params)
        if (ok) this.invalidateDetailCache({ keepIndex: true })
        return ok
    }

    async markCoverMiss(artistId: string): Promise<void> {
        return markArtistCoverMiss(this.createCoverContext(), artistId)
    }

    async updateArtist(params: { name?: string; artistId?: string; covername?: string }): Promise<boolean> {
        const ok = await updateArtistCover(this.createCoverContext(), params)
        if (ok) this.invalidateDetailCache({ keepIndex: true })
        return ok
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
            this.invalidateDetailCache()
            await this.persistNow()
            return true
        }
        return false
    }

    async rebuildFromLibrary(options?: RebuildArtistsOptions): Promise<{ total: number; pruned: number; aborted?: boolean }> {
        this.invalidateDetailCache()
        return rebuildArtistsFromLibrary(
            {
                artistsDir: this.artistsDir,
                coverDir: this.coverDir,
                ready: this.ready,
                getArtists: () => this.artists,
                setArtists: (next) => { this.artists = next },
                setDetailIndex: (index) => {
                    this.detailIndex = index
                    this.detailIndexPromise = null
                    this.detailCache.clear()
                },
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
