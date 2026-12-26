import { normalizeArtistKey, splitArtistNames } from '../artistParser'

export interface TrackArtistRewritePlan {
    changed: boolean;
    nextArtist?: string;
    nextAlbumArtist?: string;
}

/**
 * Builds normalized key set for all names that belong to the source artist
 * (its primary name plus any existing aliases).
 */
export const buildSourceArtistKeySet = (
    sourceName: string,
    sourceAliases?: string[],
): Set<string> => {
    const keys = new Set<string>()
    const add = (raw?: string) => {
        if (!raw) return
        const key = normalizeArtistKey(raw)
        if (key) keys.add(key)
    }
    add(sourceName)
    if (Array.isArray(sourceAliases)) {
        for (const al of sourceAliases) {
            add(al)
        }
    }
    return keys
}

/**
 * Rewrites a raw artist / albumArtist tag string by replacing any artist credit
 * that matches `sourceKeys` with `targetName`, preserving collaborating artists
 * and deduplicating case/normalization equivalents.
 */
export const rewriteArtistCreditString = (
    rawValue: string | undefined,
    sourceKeys: Set<string>,
    targetName: string,
): { changed: boolean; value: string } => {
    const trimmed = (rawValue || '').trim()
    if (!trimmed || sourceKeys.size === 0 || !targetName.trim()) {
        return { changed: false, value: trimmed }
    }

    const parts = splitArtistNames(trimmed)
    if (parts.length === 0) {
        if (sourceKeys.has(normalizeArtistKey(trimmed))) {
            return { changed: trimmed !== targetName, value: targetName }
        }
        return { changed: false, value: trimmed }
    }

    let matched = false
    const seen = new Set<string>()
    const nextParts: string[] = []

    for (const part of parts) {
        const key = normalizeArtistKey(part)
        const replaced = sourceKeys.has(key) ? targetName : part
        if (sourceKeys.has(key)) {
            matched = true
        }
        const replacedKey = normalizeArtistKey(replaced)
        if (!replacedKey || seen.has(replacedKey)) continue
        seen.add(replacedKey)
        nextParts.push(replaced)
    }

    if (!matched) {
        return { changed: false, value: trimmed }
    }

    const nextValue = nextParts.join(' / ')
    return {
        changed: nextValue !== trimmed,
        value: nextValue,
    }
}

/**
 * Computes whether a track's artist / albumArtist tags need to be rewritten
 * when merging a source artist into a target artist.
 * Prefers `track.artists` when multiple artists are parsed (e.g. ID3v2.3 TPE1
 * where `common.artist` only keeps the first performer).
 */
export const computeTrackArtistRewrite = (
    track: { artist?: string; artists?: string[]; albumArtist?: string },
    sourceKeys: Set<string>,
    targetName: string,
): TrackArtistRewritePlan => {
    const artistSource =
        Array.isArray(track.artists) && track.artists.length > 1
            ? track.artists.join(' / ')
            : track.artist
    const artistRes = rewriteArtistCreditString(artistSource, sourceKeys, targetName)
    const albumArtistRes = rewriteArtistCreditString(track.albumArtist, sourceKeys, targetName)

    if (!artistRes.changed && !albumArtistRes.changed) {
        return { changed: false }
    }

    return {
        changed: true,
        ...(artistRes.changed ? { nextArtist: artistRes.value } : {}),
        ...(albumArtistRes.changed ? { nextAlbumArtist: albumArtistRes.value } : {}),
    }
}
