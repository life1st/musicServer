import fs from 'fs/promises'
import { getDir } from '../file'
import { computeArtistId, normalizeArtistKey } from '../artistParser'
import { computePinyin, fileExists, normalizeLoadedArtist, safeDecode } from './helpers'
import type { Artist, ArtistOverride } from './types'

export interface LoadedArtistStore {
    artists: Artist[];
    loadedFromDisk: boolean;
    overrides: Map<string, ArtistOverride>;
    migratedLegacy: boolean;
}

export const loadArtistStore = async (params: {
    storePath: string;
    overridesPath: string;
    legacyStorePath: string;
}): Promise<LoadedArtistStore> => {
    const { storePath, overridesPath, legacyStorePath } = params
    const overrides = new Map<string, ArtistOverride>()
    let artists: Artist[] = []
    let migratedLegacy = false

    try {
        if (await fileExists(overridesPath)) {
            const rawOverrides = await fs.readFile(overridesPath, { encoding: 'utf-8' })
            const parsedOverrides = JSON.parse(rawOverrides)
            if (Array.isArray(parsedOverrides)) {
                for (const item of parsedOverrides) {
                    if (!item || typeof item.name !== 'string' || !item.name.trim()) continue
                    const artistId = item.artistId || computeArtistId(item.name)
                    overrides.set(artistId, {
                        artistId,
                        name: item.name.trim(),
                        ...(item.cover ? { cover: item.cover } : {}),
                        ...(item.coverSource ? { coverSource: item.coverSource } : {}),
                        ...(Array.isArray(item.aliases) && item.aliases.length > 0 ? { aliases: item.aliases } : {}),
                        ...(typeof item.coverFetchedAt === 'number' ? { coverFetchedAt: item.coverFetchedAt } : {}),
                        ...(typeof item.coverMissAt === 'number' ? { coverMissAt: item.coverMissAt } : {}),
                    })
                }
            }
        }

        if (await fileExists(storePath)) {
            const raw = await fs.readFile(storePath, { encoding: 'utf-8' })
            const parsed = JSON.parse(raw)
            if (Array.isArray(parsed)) {
                artists = parsed
                    .map(item => normalizeLoadedArtist(item))
                    .filter((item): item is Artist => item !== null)

                // Seed overrides from existing manual/online/local covers if overrides file wasn't created yet
                for (const artist of artists) {
                    const hasCustomCover = Boolean(
                        artist.cover &&
                        artist.coverSource &&
                        artist.coverSource !== 'album_fallback' &&
                        artist.coverSource !== 'none',
                    )
                    if (!overrides.has(artist.artistId) && (hasCustomCover || (artist.aliases && artist.aliases.length > 0))) {
                        overrides.set(artist.artistId, {
                            artistId: artist.artistId,
                            name: artist.name,
                            ...(hasCustomCover
                                ? { cover: artist.cover, coverSource: artist.coverSource as 'manual' | 'local' | 'online' }
                                : {}),
                            ...(artist.aliases && artist.aliases.length > 0 ? { aliases: artist.aliases } : {}),
                            ...(artist.coverFetchedAt ? { coverFetchedAt: artist.coverFetchedAt } : {}),
                            ...(artist.coverMissAt ? { coverMissAt: artist.coverMissAt } : {}),
                        })
                    }
                }
                return { artists, loadedFromDisk: true, overrides, migratedLegacy: false }
            }
        }

        if (await fileExists(legacyStorePath)) {
            const legacyRaw = await fs.readFile(legacyStorePath, { encoding: 'utf-8' })
            if (legacyRaw.trim()) {
                artists = legacyRaw
                    .split(/\r?\n/)
                    .map(line => line.trim())
                    .filter(Boolean)
                    .map(line => {
                        const [rawName, rawPinyin, rawCover] = line.split(' ')
                        const name = safeDecode(rawName || '')
                        if (!name) return null
                        const cover = rawCover && rawCover !== 'undefined' && rawCover !== 'null'
                            ? rawCover
                            : undefined
                        const artist: Artist = {
                            artistId: computeArtistId(name),
                            name,
                            normalizedName: normalizeArtistKey(name),
                            pinyin: rawPinyin && rawPinyin !== 'undefined' ? rawPinyin : computePinyin(name),
                            ...(cover ? { cover, coverSource: 'manual' as const } : { coverSource: 'none' as const }),
                        }
                        if (cover) {
                            overrides.set(artist.artistId, {
                                artistId: artist.artistId,
                                name,
                                cover,
                                coverSource: 'manual',
                            })
                        }
                        return artist
                    })
                    .filter((item): item is Artist => item !== null)
                migratedLegacy = true
                return { artists, loadedFromDisk: true, overrides, migratedLegacy }
            }
        }
    } catch (err) {
        console.warn('[artists] failed to load artist store:', err)
    }

    return { artists, loadedFromDisk: false, overrides, migratedLegacy }
}

export const writeArtistStoreAtomic = async (params: {
    artistsDir: string;
    storePath: string;
    overridesPath: string;
    artists: Artist[];
    overrides: Map<string, ArtistOverride>;
}): Promise<void> => {
    const { artistsDir, storePath, overridesPath, artists, overrides } = params
    getDir(artistsDir)
    const suffix = `${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`
    const tmpStorePath = `${storePath}.${suffix}`
    const tmpOverridesPath = `${overridesPath}.${suffix}`
    const payload = JSON.stringify(artists, null, 2)
    const overridesPayload = JSON.stringify(Array.from(overrides.values()), null, 2)
    try {
        await fs.writeFile(tmpStorePath, payload, { encoding: 'utf-8' })
        await fs.rename(tmpStorePath, storePath)
        await fs.writeFile(tmpOverridesPath, overridesPayload, { encoding: 'utf-8' })
        await fs.rename(tmpOverridesPath, overridesPath)
    } catch (err) {
        try { await fs.unlink(tmpStorePath) } catch { /* ignore */ }
        try { await fs.unlink(tmpOverridesPath) } catch { /* ignore */ }
        console.warn('[artists] failed to save artist store:', err)
    }
}
