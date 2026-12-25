import { shouldIgnorePath } from '../../utils/scanner'
import { libraryModel } from '../../model/libraryModel'
import { albumModel } from '../../model/albumModel'
import { deleteCachedLyric } from '../../utils/lyrics'
import {
    DETAILED_LOG_THRESHOLD,
    LYRIC_DELETE_CONCURRENCY,
    formatDisplayPath,
    type ComputePruneCandidatesOptions,
    type ComputePruneCandidatesResult,
    type PruneCandidate,
    type PruneMetaEntry,
    type ScanLogLevel,
} from './types'

export const computePruneCandidates = (
    existingMap: ReadonlyMap<string, PruneMetaEntry>,
    discoveredSet: ReadonlySet<string>,
    opts: ComputePruneCandidatesOptions,
): ComputePruneCandidatesResult => {
    const {
        musicDir,
        extraIgnore,
        rootReadable,
        dirErrorsCount,
        pruneMissing,
    } = opts
    const toRemove = new Map<string, PruneCandidate>()
    const counts = { ignored: 0, corrupt: 0, missing: 0 }

    for (const [existingPath, meta] of existingMap.entries()) {
        if (shouldIgnorePath(existingPath, musicDir, extraIgnore)) {
            toRemove.set(existingPath, { id: meta.id, albumId: meta.albumId, reason: 'ignored' })
            counts.ignored++
        } else if ((!meta.id || !meta.id.trim()) && rootReadable && !discoveredSet.has(existingPath)) {
            toRemove.set(existingPath, { id: meta.id, albumId: meta.albumId, reason: 'corrupt' })
            counts.corrupt++
        }
    }

    let skippedReason: string | undefined
    if (pruneMissing) {
        if (!rootReadable) {
            skippedReason = '音乐目录不可读，已跳过清理'
        } else if (dirErrorsCount > 0) {
            skippedReason = `有 ${dirErrorsCount} 个目录读取失败，为避免误删已跳过清理失效曲目`
        } else {
            for (const [existingPath, meta] of existingMap.entries()) {
                if (!discoveredSet.has(existingPath) && !toRemove.has(existingPath)) {
                    toRemove.set(existingPath, { id: meta.id, albumId: meta.albumId, reason: 'missing' })
                    counts.missing++
                }
            }
        }
    }

    return {
        toRemove,
        counts,
        ...(skippedReason ? { skippedReason } : {}),
    }
}

export interface ExecutePruneParams {
    existingMap: Map<string, PruneMetaEntry>;
    discoveredSet: ReadonlySet<string>;
    musicDir: string;
    extraIgnore: Set<string>;
    rootReadable: boolean;
    dirErrorsCount: number;
    pruneMissing: boolean;
    signal: AbortSignal;
    onPhasePrune: () => void;
    onSkippedReason: (reason: string) => void;
    onPruned: (delta: number) => void;
    getTotalPruned: () => number;
    onLog: (level: ScanLogLevel, message: string, filePath?: string) => void;
}

export interface ExecutePruneResult {
    wroteLibrary: boolean;
    wroteAlbums: boolean;
}

export const executePrune = async (params: ExecutePruneParams): Promise<ExecutePruneResult> => {
    const {
        existingMap,
        discoveredSet,
        musicDir,
        extraIgnore,
        rootReadable,
        dirErrorsCount,
        pruneMissing,
        signal,
        onPhasePrune,
        onSkippedReason,
        onPruned,
        getTotalPruned,
        onLog,
    } = params

    let wroteLibrary = false
    let wroteAlbums = false

    const { toRemove, skippedReason } = computePruneCandidates(existingMap, discoveredSet, {
        musicDir,
        extraIgnore,
        rootReadable,
        dirErrorsCount,
        pruneMissing,
    })
    if (skippedReason) {
        onSkippedReason(skippedReason)
    }

    const corruptNoPathRemoved = await libraryModel.deleteCorruptEmptyIdWithoutPath()
    if (corruptNoPathRemoved > 0) {
        onPruned(corruptNoPathRemoved)
        wroteLibrary = true
        onLog('info', `Pruned ${corruptNoPathRemoved} corrupt records with empty id and path`)
    }

    if (toRemove.size === 0) {
        return { wroteLibrary, wroteAlbums }
    }

    onPhasePrune()
    let ignoredPruned = 0
    let missingPruned = 0
    let corruptPruned = 0
    const logPruneDetails = toRemove.size <= DETAILED_LOG_THRESHOLD

    const idsToDelete: string[] = []
    const pathsWithoutIdToDelete: string[] = []
    const albumRemovals = new Map<string, Set<string>>()
    const pathsForLyricCleanup: string[] = []

    for (const [existingPath, info] of toRemove.entries()) {
        if (signal.aborted) break
        const trimmedId = info.id && info.id.trim()
        if (trimmedId) {
            idsToDelete.push(trimmedId)
        } else {
            pathsWithoutIdToDelete.push(existingPath)
        }
        existingMap.delete(existingPath)
        if (info.reason === 'ignored') ignoredPruned++
        else if (info.reason === 'corrupt') corruptPruned++
        else missingPruned++
        if (info.albumId && trimmedId) {
            let set = albumRemovals.get(info.albumId)
            if (!set) {
                set = new Set<string>()
                albumRemovals.set(info.albumId, set)
            }
            set.add(trimmedId)
        }
        pathsForLyricCleanup.push(existingPath)
        if (logPruneDetails) {
            onLog('info', `Pruned (${info.reason})`, formatDisplayPath(existingPath, musicDir))
        }
    }

    const [deletedByIdCount, deletedByPathCount] = await Promise.all([
        libraryModel.deleteByIds(idsToDelete),
        libraryModel.deleteByPaths(pathsWithoutIdToDelete),
    ])
    const totalDeleted = deletedByIdCount + deletedByPathCount
    if (totalDeleted > 0) {
        onPruned(totalDeleted)
        wroteLibrary = true
    }

    const updatedAlbumsCount = await albumModel.bulkRemoveMusicFromAlbums(albumRemovals)
    if (updatedAlbumsCount > 0) wroteAlbums = true

    if (pathsForLyricCleanup.length > 0 && !signal.aborted) {
        let lyricCursor = 0
        const lyricWorker = async () => {
            while (!signal.aborted) {
                const idx = lyricCursor++
                if (idx >= pathsForLyricCleanup.length) return
                await deleteCachedLyric(pathsForLyricCleanup[idx]).catch(() => false)
            }
        }
        await Promise.all(
            Array.from(
                { length: Math.min(LYRIC_DELETE_CONCURRENCY, pathsForLyricCleanup.length) },
                () => lyricWorker(),
            ),
        )
    }

    const removedAlbums = await albumModel.deleteEmptyAlbums()
    if (removedAlbums > 0) wroteAlbums = true
    onLog(
        'info',
        `Pruned ${getTotalPruned()} tracks (ignored=${ignoredPruned}, missing=${missingPruned}, corrupt=${corruptPruned}, emptyAlbums=${removedAlbums})`,
    )

    return { wroteLibrary, wroteAlbums }
}
