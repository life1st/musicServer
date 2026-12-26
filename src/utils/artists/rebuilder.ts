import crypto from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import { getDir } from '../file'
import { isPathInsideDir } from '../security'
import { ALLOWED_IMAGE_EXTENSIONS } from '../uploadUtil'
import { libraryModel } from '../../model/libraryModel'
import { albumModel } from '../../model/albumModel'
import { excludeProps } from '../obj'
import type { Music } from '../../types/Music'
import {
    computeArtistId,
    isCompilationArtistName,
    normalizeArtistKey,
    parseArtistMetadata,
    splitArtistNames,
} from '../artistParser'
import {
    computePinyin,
    fileExists,
    makeAlbumFallbackCoverName,
    readDirFileSet,
} from './helpers'
import type {
    AggArtist,
    Artist,
    ArtistCoverSource,
    ArtistOverride,
    RebuildArtistsOptions,
} from './types'

import type { ArtistDetailIndexEntry } from './detailQuery'

export interface ArtistRebuildContext {
    artistsDir: string;
    coverDir: string;
    ready: Promise<void>;
    getArtists: () => Artist[];
    setArtists: (next: Artist[]) => void;
    setDetailIndex?: (index: Map<string, ArtistDetailIndexEntry>) => void;
    overrides: Map<string, ArtistOverride>;
    getAliasMap: () => Map<string, string>;
    persistNow: () => Promise<void>;
}

/**
 * Rebuilds the derived artist index from libraryModel + albumModel.
 * - Splits multi-artist credits & cleans mojibake/compilation noise
 * - Preserves manual/online/local covers & aliases
 * - Assigns representative album cover fallback when no artist portrait exists
 * - Removes orphan/ghost artists with 0 songs
 */
export const rebuildArtistsFromLibrary = async (
    ctx: ArtistRebuildContext,
    options?: RebuildArtistsOptions,
): Promise<{ total: number; pruned: number; aborted?: boolean }> => {
    await ctx.ready
    const signal = options?.signal
    const onProgress = options?.onProgress
    const onLog = options?.onLog
    const aliasMap = ctx.getAliasMap()
    const prevCount = ctx.getArtists().length

    if (signal?.aborted) {
        return { total: prevCount, pruned: 0, aborted: true }
    }
    onProgress?.({ phase: 'loading', done: 0, total: 0 })

    const [allMusic, allAlbums, knownCoverFiles, knownArtistFiles] = await Promise.all([
        libraryModel.getMusicList(0, 100_000),
        albumModel.getAlbumListBy({}, { pageNum: 0, limit: 100_000 }),
        readDirFileSet(ctx.coverDir),
        readDirFileSet(ctx.artistsDir),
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
            if (isPathInsideDir(ctx.coverDir, resolvedCover) && path.dirname(resolvedCover) === ctx.coverDir) {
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

    const aggMap = new Map<string, AggArtist>()

    const ensureAgg = (rawName: string): AggArtist => {
        const mapped = aliasMap.get(normalizeArtistKey(rawName)) || rawName
        const artistId = computeArtistId(mapped)
        let entry = aggMap.get(artistId)
        if (!entry) {
            const override = ctx.overrides.get(artistId)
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
        const override = ctx.overrides.get(agg.artistId)
        let cover: string | undefined
        let coverSource: ArtistCoverSource = 'none'
        let coverFetchedAt = override?.coverFetchedAt
        const coverMissAt = override?.coverMissAt

        // P1 & P3: Preserve existing manual / online / local cover if file still exists
        if (override?.cover && override.coverSource) {
            const coverBaseName = path.basename(override.cover)
            const candidatePath = path.resolve(ctx.artistsDir, coverBaseName)
            if (isPathInsideDir(ctx.artistsDir, candidatePath) && knownArtistFiles.has(coverBaseName)) {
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
                        const destPath = path.resolve(ctx.artistsDir, savedName)
                        if (isPathInsideDir(ctx.artistsDir, destPath)) {
                            getDir(ctx.artistsDir)
                            await fs.writeFile(destPath, buf)
                            cover = savedName
                            coverSource = 'local'
                            coverFetchedAt = Date.now()
                            ctx.overrides.set(agg.artistId, {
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
    const nextDetailIndex = new Map<string, ArtistDetailIndexEntry>()
    for (const agg of aggMap.values()) {
        nextDetailIndex.set(agg.artistId, {
            songIds: Array.from(agg.songIds),
            ownedAlbumIds: Array.from(agg.primaryAlbumIds),
        })
    }
    ctx.setArtists(nextArtists)
    ctx.setDetailIndex?.(nextDetailIndex)
    await ctx.persistNow()

    return {
        total: nextArtists.length,
        pruned: Math.max(0, prevCount - nextArtists.length),
    }
}

export const getAbnormalTracks = async (limit = 100): Promise<{ total: number; items: Music[] }> => {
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
