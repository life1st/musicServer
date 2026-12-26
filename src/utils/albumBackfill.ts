import fs from 'fs/promises'
import path from 'path'
import { albumModel, type AlbumModel } from '../model/albumModel'
import { libraryModel, type LibraryModel } from '../model/libraryModel'
import { computePinyin } from './pinyin'
import { DB_DIR } from './path'
import type { Album } from '../types/Album'
import type { Music } from '../types/Music'

export const ALBUM_BACKFILL_MARKER_NAME = '.album_meta_backfill_v1.done'

export interface BackfillAlbumOptions {
    dryRun?: boolean;
    force?: boolean;
    library?: LibraryModel;
    albums?: AlbumModel;
}

export interface BackfillAlbumSummary {
    totalAlbums: number;
    updatedAlbums: number;
    backfilledAddedAt: number;
    skippedNoTracks: number;
}

export interface BackfillOnceResult {
    skipped: boolean;
    summary?: BackfillAlbumSummary;
    durationMs?: number;
}

const getTrackTimestamp = (track: Pick<Music, 'addedAt' | 'mtimeMs'>): number => {
    if (typeof track.addedAt === 'number' && Number.isFinite(track.addedAt) && track.addedAt > 0) {
        return track.addedAt
    }
    if (typeof track.mtimeMs === 'number' && Number.isFinite(track.mtimeMs) && track.mtimeMs > 0) {
        return track.mtimeMs
    }
    return 0
}

export const computeLatestAlbumTimestamps = (tracks: Music[]): {
    byTrackId: Map<string, number>;
    byAlbumId: Map<string, number>;
} => {
    const byTrackId = new Map<string, number>()
    const byAlbumId = new Map<string, number>()
    for (const track of tracks) {
        const ts = getTrackTimestamp(track)
        if (ts <= 0) continue
        if (track.id) {
            byTrackId.set(track.id, ts)
        }
        if (track.albumId) {
            const prev = byAlbumId.get(track.albumId) ?? 0
            if (ts > prev) {
                byAlbumId.set(track.albumId, ts)
            }
        }
    }
    return { byTrackId, byAlbumId }
}

export const resolveAlbumLatestTrackTimestamp = (
    album: Pick<Album, 'albumId' | 'musicIds'>,
    tsIndex: { byTrackId: Map<string, number>; byAlbumId: Map<string, number> },
): number => {
    let latest = tsIndex.byAlbumId.get(album.albumId) ?? 0
    if (Array.isArray(album.musicIds)) {
        for (const id of album.musicIds) {
            const ts = tsIndex.byTrackId.get(id) ?? 0
            if (ts > latest) {
                latest = ts
            }
        }
    }
    return latest
}

export const runBackfillAlbumMeta = async (
    options: BackfillAlbumOptions = {},
): Promise<BackfillAlbumSummary> => {
    const {
        dryRun = false,
        force = false,
        library = libraryModel,
        albums = albumModel,
    } = options
    const [allTracks, allAlbums] = await Promise.all([
        library.getMusicList(0, 1_000_000),
        albums.getAllAlbums(),
    ])
    const tsIndex = computeLatestAlbumTimestamps(allTracks)

    let updatedAlbums = 0
    let backfilledAddedAt = 0
    let skippedNoTracks = 0

    for (const alb of allAlbums) {
        if (!alb?.albumId) continue
        const latestTs = resolveAlbumLatestTrackTimestamp(alb, tsIndex)
        const needsAddedAt =
            force ||
            typeof alb.addedAt !== 'number' ||
            !Number.isFinite(alb.addedAt) ||
            alb.addedAt <= 0
        const nextAddedAt = needsAddedAt && latestTs > 0 ? latestTs : alb.addedAt
        const nextNamePinyin = computePinyin(alb.name || '')
        const nextArtistPinyin = computePinyin(alb.albumArtist || alb.artist || '')

        if (needsAddedAt && latestTs <= 0) {
            skippedNoTracks++
        }

        const addedAtChanged = typeof nextAddedAt === 'number' && nextAddedAt !== alb.addedAt
        const pinyinChanged =
            nextNamePinyin !== alb.namePinyin || nextArtistPinyin !== alb.artistPinyin
        if (!addedAtChanged && !pinyinChanged) {
            continue
        }

        if (addedAtChanged) {
            backfilledAddedAt++
        }
        updatedAlbums++

        if (!dryRun) {
            await albums.updateAlbum({
                albumInfo: {
                    ...alb,
                    ...(typeof nextAddedAt === 'number' ? { addedAt: nextAddedAt } : {}),
                    namePinyin: nextNamePinyin,
                    artistPinyin: nextArtistPinyin,
                },
            })
        }
    }

    if (!dryRun && updatedAlbums > 0) {
        await albums.compactDatafile()
    }

    return {
        totalAlbums: allAlbums.length,
        updatedAlbums,
        backfilledAddedAt,
        skippedNoTracks,
    }
}

const fileExists = async (filePath: string): Promise<boolean> => {
    try {
        await fs.access(filePath)
        return true
    } catch {
        return false
    }
}

export const runAlbumMetaBackfillOnce = async (options?: {
    dbDir?: string;
    library?: LibraryModel;
    albums?: AlbumModel;
}): Promise<BackfillOnceResult> => {
    const dbDir = options?.dbDir ?? DB_DIR
    const markerPath = path.join(dbDir, ALBUM_BACKFILL_MARKER_NAME)
    if (await fileExists(markerPath)) {
        return { skipped: true }
    }

    const startedAt = Date.now()
    console.log('[migration:album-meta] starting one-off historical album metadata backfill...')
    try {
        const summary = await runBackfillAlbumMeta({
            dryRun: false,
            force: false,
            library: options?.library,
            albums: options?.albums,
        })
        const durationMs = Date.now() - startedAt
        await fs.mkdir(dbDir, { recursive: true })
        await fs.writeFile(
            markerPath,
            JSON.stringify({
                completedAt: new Date().toISOString(),
                durationMs,
                ...summary,
            }, null, 2),
            'utf8',
        )
        console.log(
            '[migration:album-meta] completed:',
            JSON.stringify({ durationMs, ...summary }),
        )
        return { skipped: false, summary, durationMs }
    } catch (err) {
        console.error('[migration:album-meta] failed (will retry on next startup):', err)
        throw err
    }
}
