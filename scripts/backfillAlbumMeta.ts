import { albumModel } from '../src/model/albumModel'
import { libraryModel } from '../src/model/libraryModel'
import { computePinyin } from '../src/utils/pinyin'
import type { Album } from '../src/types/Album'
import type { Music } from '../src/types/Music'

export interface BackfillAlbumOptions {
    dryRun?: boolean;
    force?: boolean;
}

export interface BackfillAlbumSummary {
    totalAlbums: number;
    updatedAlbums: number;
    backfilledAddedAt: number;
    skippedNoTracks: number;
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
    const { dryRun = false, force = false } = options
    const [allTracks, allAlbums] = await Promise.all([
        libraryModel.getMusicList(0, 1_000_000),
        albumModel.getAllAlbums(),
    ])
    const tsIndex = computeLatestAlbumTimestamps(allTracks)

    let updatedAlbums = 0
    let backfilledAddedAt = 0
    let skippedNoTracks = 0

    for (const alb of allAlbums) {
        if (!alb?.albumId) continue
        const latestTs = resolveAlbumLatestTrackTimestamp(alb, tsIndex)
        const needsAddedAt = force || typeof alb.addedAt !== 'number' || !Number.isFinite(alb.addedAt) || alb.addedAt <= 0
        const nextAddedAt = needsAddedAt && latestTs > 0 ? latestTs : alb.addedAt
        const nextNamePinyin = computePinyin(alb.name || '')
        const nextArtistPinyin = computePinyin(alb.albumArtist || alb.artist || '')

        if (needsAddedAt && latestTs <= 0) {
            skippedNoTracks++
        }

        const addedAtChanged = typeof nextAddedAt === 'number' && nextAddedAt !== alb.addedAt
        const pinyinChanged = nextNamePinyin !== alb.namePinyin || nextArtistPinyin !== alb.artistPinyin
        if (!addedAtChanged && !pinyinChanged) {
            continue
        }

        if (addedAtChanged) {
            backfilledAddedAt++
        }
        updatedAlbums++

        if (!dryRun) {
            await albumModel.updateAlbum({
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
        await albumModel.compactDatafile()
    }

    return {
        totalAlbums: allAlbums.length,
        updatedAlbums,
        backfilledAddedAt,
        skippedNoTracks,
    }
}

const main = async () => {
    const args = new Set(process.argv.slice(2))
    const dryRun = args.has('--dry-run')
    const force = args.has('--force')
    try {
        const summary = await runBackfillAlbumMeta({ dryRun, force })
        console.log('[backfillAlbumMeta] done:', JSON.stringify({ dryRun, force, ...summary }))
    } finally {
        libraryModel.stopAutocompaction()
        albumModel.stopAutocompaction()
    }
}

if (require.main === module) {
    main().catch((err) => {
        console.error('[backfillAlbumMeta] failed:', err)
        process.exitCode = 1
    })
}
