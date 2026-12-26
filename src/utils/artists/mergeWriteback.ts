import fs from 'fs/promises'
import type ID3 from 'node-id3'
import { albumModel } from '../../model/albumModel'
import { libraryModel } from '../../model/libraryModel'
import { playlistModel } from '../../model/playlistModel'
import { trackSemanticsModel } from '../../model/trackSemanticsModel'
import { album as albumController } from '../../controller/album'
import type { Music } from '../../types/Music'
import { updateMusicID3 } from '../file'
import { getMusicData } from '../music'
import {
    buildSourceArtistKeySet,
    computeTrackArtistRewrite,
    rewriteArtistCreditString,
} from './mergeRewrite'
import type { MergeArtistsWritebackStats } from './types'

const WRITEBACK_CONCURRENCY = 2
const pathWriteLocks = new Map<string, Promise<unknown>>()

const withPathWriteLock = <T>(filePath: string, fn: () => Promise<T>): Promise<T> => {
    const prev = pathWriteLocks.get(filePath) || Promise.resolve()
    const next = prev.then(fn, fn)
    const cleanup = () => {
        if (pathWriteLocks.get(filePath) === tracked) {
            pathWriteLocks.delete(filePath)
        }
    }
    const tracked = next.then(cleanup, cleanup)
    pathWriteLocks.set(filePath, tracked)
    return next
}

const fileExists = async (filePath: string): Promise<boolean> => {
    try {
        const stat = await fs.stat(filePath)
        return stat.isFile()
    } catch {
        return false
    }
}

interface TrackWritebackItem {
    music: Music;
    nextArtist?: string;
    nextAlbumArtist?: string;
}

const writebackSingleTrack = async (
    item: TrackWritebackItem,
    aliasMap: Map<string, string>,
): Promise<'updated' | 'skipped' | 'failed'> => {
    const { music, nextArtist, nextAlbumArtist } = item
    const filePath = music.path
    if (!filePath) return 'skipped'

    return withPathWriteLock(filePath, async () => {
        const latest = await libraryModel.getMusic(music.id)
        if (!latest?.path) return 'skipped'
        if (!(await fileExists(latest.path))) return 'skipped'

        const tags: ID3.Tags = {}
        if (nextArtist !== undefined) {
            tags.artist = nextArtist
        }
        if (nextAlbumArtist !== undefined) {
            tags.performerInfo = nextAlbumArtist
        }
        if (Object.keys(tags).length === 0) return 'skipped'

        const written = await updateMusicID3(latest.path, tags)
        if (!written) return 'failed'

        const nextMeta = await getMusicData(latest.path, {
            extractCover: false,
            artistAliases: aliasMap,
        })
        if (!nextMeta.coverId && latest.coverId) {
            nextMeta.coverId = latest.coverId
        }
        if (!nextMeta.coverUrl && latest.coverUrl) {
            nextMeta.coverUrl = latest.coverUrl
        }

        const idChanged = nextMeta.id !== latest.id
        const albumChanged = Boolean(latest.albumId && nextMeta.albumId && latest.albumId !== nextMeta.albumId)

        if (idChanged) {
            await Promise.all([
                albumModel.replaceMusicId(latest.id, nextMeta.id, latest.albumId),
                playlistModel.replaceMusicId(latest.id, nextMeta.id),
                trackSemanticsModel.replaceMusicId(latest.id, nextMeta.id),
            ])
        }

        if (albumChanged && latest.albumId) {
            await albumModel.removeMusicFromAlbum(latest.albumId, nextMeta.id)
            if (idChanged) {
                await albumModel.removeMusicFromAlbum(latest.albumId, latest.id)
            }
        }

        await albumController.updateAlbumBy({ music: nextMeta, skipCoverExtract: true })
        await libraryModel.updateMusic(nextMeta, { prevId: latest.id })
        return 'updated'
    })
}

export const writebackMergedArtistMetadata = async (params: {
    sourceName: string;
    sourceAliases?: string[];
    targetName: string;
    aliasMap: Map<string, string>;
}): Promise<MergeArtistsWritebackStats> => {
    const sourceKeys = buildSourceArtistKeySet(params.sourceName, params.sourceAliases)
    const allMusic = await libraryModel.getMusicList(0, 100_000)

    const candidates: TrackWritebackItem[] = []
    for (const music of allMusic) {
        const plan = computeTrackArtistRewrite(
            { artist: music.artist, artists: music.artists, albumArtist: music.albumArtist },
            sourceKeys,
            params.targetName,
        )
        if (plan.changed) {
            candidates.push({
                music,
                nextArtist: plan.nextArtist,
                nextAlbumArtist: plan.nextAlbumArtist,
            })
        }
    }

    const stats: MergeArtistsWritebackStats = {
        total: candidates.length,
        updated: 0,
        skipped: 0,
        failed: 0,
    }

    let cursor = 0
    const workerCount = Math.min(WRITEBACK_CONCURRENCY, Math.max(1, candidates.length))
    const workers = Array.from({ length: workerCount }, async () => {
        while (cursor < candidates.length) {
            const idx = cursor++
            const item = candidates[idx]
            try {
                const outcome = await writebackSingleTrack(item, params.aliasMap)
                stats[outcome]++
            } catch (err) {
                console.warn(`[mergeWriteback] failed for ${item.music.path || item.music.id}:`, err)
                stats.failed++
            }
        }
    })
    await Promise.all(workers)

    // Update any remaining album documents whose artist/albumArtist still references the source name
    const allAlbums = await albumModel.getAlbumListBy({}, { pageNum: 0, limit: 100_000 })
    for (const alb of allAlbums) {
        const artistRes = rewriteArtistCreditString(alb.artist, sourceKeys, params.targetName)
        const albumArtistRes = rewriteArtistCreditString(alb.albumArtist, sourceKeys, params.targetName)
        if (!artistRes.changed && !albumArtistRes.changed) continue
        await albumModel.updateAlbum({
            albumInfo: {
                ...alb,
                ...(artistRes.changed ? { artist: artistRes.value } : {}),
                ...(albumArtistRes.changed ? { albumArtist: albumArtistRes.value } : {}),
            },
        })
    }

    await albumModel.deleteEmptyAlbums()
    return stats
}
