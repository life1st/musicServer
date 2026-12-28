import crypto from 'crypto'
import fs from 'fs/promises'
import { createReadStream, type ReadStream } from 'fs'
import path from 'path'
import { getDir } from '../file'
import { isPathInsideDir } from '../security'
import { ALLOWED_IMAGE_EXTENSIONS } from '../uploadUtil'
import { ALBUM_FALLBACK_COVER_RE, fileExists, safeDecode } from './helpers'
import type { Artist, ArtistOverride } from './types'

export interface ArtistCoverContext {
    artistsDir: string;
    uploadTmpDir: string;
    coverDir: string;
    ready: Promise<void>;
    artists: Artist[];
    overrides: Map<string, ArtistOverride>;
    persistNow: () => Promise<void>;
    scheduleSave: () => void;
    markDirty: () => void;
}

export const getArtistCoverPath = async (
    ctx: ArtistCoverContext,
    coverName?: string,
): Promise<string | null> => {
    await ctx.ready
    if (!coverName || coverName === 'undefined' || coverName === 'null') {
        return null
    }

    const decoded = safeDecode(coverName)
    const baseName = path.basename(decoded)

    const albumFallbackMatch = ALBUM_FALLBACK_COVER_RE.exec(baseName)
    if (albumFallbackMatch) {
        const albumId = albumFallbackMatch[1]
        const albumCoverPath = path.resolve(ctx.coverDir, `${albumId}.jpg`)
        if (isPathInsideDir(ctx.coverDir, albumCoverPath) && await fileExists(albumCoverPath)) {
            return albumCoverPath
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
        const coverPath = path.resolve(ctx.artistsDir, candidate)
        if (!isPathInsideDir(ctx.artistsDir, coverPath)) {
            continue
        }
        if (await fileExists(coverPath)) {
            return coverPath
        }
    }

    return null
}

export const getArtistCoverStream = async (
    ctx: ArtistCoverContext,
    coverName?: string,
): Promise<ReadStream | null> => {
    const coverPath = await getArtistCoverPath(ctx, coverName)
    return coverPath ? createReadStream(coverPath) : null
}

export const setArtistCoverFromBuffer = async (
    ctx: ArtistCoverContext,
    params: {
        artistIdOrName: string;
        buffer: Buffer;
        ext?: string;
        source: 'local' | 'online' | 'manual';
    },
): Promise<boolean> => {
    await ctx.ready
    const ext = (params.ext || '.jpg').toLowerCase()
    if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) return false

    const index = ctx.artists.findIndex(
        a => a.artistId === params.artistIdOrName || a.name === params.artistIdOrName,
    )
    if (index < 0) return false
    const target = ctx.artists[index]
    if (target.coverSource === 'manual' && params.source !== 'manual') {
        return false
    }

    const safeHash = crypto.createHash('md5').update(target.artistId || target.name).digest('hex')
    const savedCoverName = `${safeHash}${ext}`
    const coverPath = path.resolve(ctx.artistsDir, savedCoverName)
    if (!isPathInsideDir(ctx.artistsDir, coverPath)) return false

    getDir(ctx.artistsDir)
    const tmpPath = `${coverPath}.${process.pid}.${Date.now()}.tmp`
    try {
        await fs.writeFile(tmpPath, params.buffer)
        await fs.rename(tmpPath, coverPath)
    } catch {
        try { await fs.unlink(tmpPath) } catch {}
        return false
    }

    const now = Date.now()
    ctx.artists[index] = {
        ...target,
        cover: savedCoverName,
        coverSource: params.source,
        coverFetchedAt: now,
        coverMissAt: undefined,
    }

    const prevOverride = ctx.overrides.get(target.artistId)
    ctx.overrides.set(target.artistId, {
        artistId: target.artistId,
        name: target.name,
        ...(prevOverride?.aliases ? { aliases: prevOverride.aliases } : {}),
        cover: savedCoverName,
        coverSource: params.source,
        coverFetchedAt: now,
    })

    await ctx.persistNow()
    return true
}

export const markArtistCoverMiss = async (
    ctx: ArtistCoverContext,
    artistId: string,
): Promise<void> => {
    await ctx.ready
    const now = Date.now()
    const index = ctx.artists.findIndex(a => a.artistId === artistId)
    if (index >= 0) {
        ctx.artists[index] = {
            ...ctx.artists[index],
            coverMissAt: now,
        }
    }
    const prev = ctx.overrides.get(artistId)
    if (prev) {
        ctx.overrides.set(artistId, { ...prev, coverMissAt: now })
    } else if (index >= 0) {
        ctx.overrides.set(artistId, {
            artistId,
            name: ctx.artists[index].name,
            coverMissAt: now,
        })
    }
    ctx.markDirty()
    ctx.scheduleSave()
}

export const updateArtistCover = async (
    ctx: ArtistCoverContext,
    { name, artistId, covername }: { name?: string; artistId?: string; covername?: string },
): Promise<boolean> => {
    await ctx.ready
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

    const index = ctx.artists.findIndex(artist =>
        (artistId && artist.artistId === artistId) ||
        (name && (artist.name === name || artist.artistId === name)),
    )
    if (index < 0) {
        return false
    }
    const target = ctx.artists[index]

    const coverTmpPath = path.resolve(ctx.uploadTmpDir, covername)
    if (!isPathInsideDir(ctx.uploadTmpDir, coverTmpPath)) {
        return false
    }
    if (!(await fileExists(coverTmpPath))) {
        return false
    }

    const safeHash = crypto.createHash('md5').update(target.name).digest('hex')
    const savedCoverName = `${safeHash}${ext}`
    const coverPath = path.resolve(ctx.artistsDir, savedCoverName)
    if (!isPathInsideDir(ctx.artistsDir, coverPath)) {
        return false
    }

    getDir(ctx.artistsDir)
    await fs.rename(coverTmpPath, coverPath)

    const prevCover = target.cover
    if (
        prevCover &&
        prevCover !== savedCoverName &&
        prevCover !== 'undefined' &&
        !ALBUM_FALLBACK_COVER_RE.test(prevCover)
    ) {
        const prevPath = path.resolve(ctx.artistsDir, path.basename(prevCover))
        if (isPathInsideDir(ctx.artistsDir, prevPath)) {
            try {
                await fs.unlink(prevPath)
            } catch {}
        }
    }

    ctx.artists[index] = {
        ...target,
        cover: savedCoverName,
        coverSource: 'manual',
        coverFetchedAt: Date.now(),
        coverMissAt: undefined,
    }

    const prevOverride = ctx.overrides.get(target.artistId)
    ctx.overrides.set(target.artistId, {
        artistId: target.artistId,
        name: target.name,
        ...(prevOverride?.aliases ? { aliases: prevOverride.aliases } : {}),
        cover: savedCoverName,
        coverSource: 'manual',
        coverFetchedAt: Date.now(),
    })

    await ctx.persistNow()
    return true
}
