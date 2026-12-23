import path from 'path'
import Datastore from '@seald-io/nedb'
import { DB_DIR } from '../utils/path'
import { getDir } from '../utils/file'
import type { Music } from '../types/Music'
import type { SemanticCoverageStats, TrackSemanticsRecord } from '../types/semantics'
import { computeTrackMetaHash } from '../utils/semantics'

const AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000

export type TrackSemanticsDoc = TrackSemanticsRecord & { _id?: string }

export type TrackSemanticStatus = 'untagged' | 'low_confidence' | 'stale' | 'manual' | 'ok'

export function classifyTrackSemanticStatus(
    music: Music,
    sem: TrackSemanticsRecord | undefined
): TrackSemanticStatus {
    if (!sem) return 'untagged'
    if (sem.source === 'manual') return 'manual'
    const expectedHash = computeTrackMetaHash(music)
    if (sem.metaHash !== expectedHash) return 'stale'
    if (sem.confidence < 0.5) return 'low_confidence'
    return 'ok'
}

export class TrackSemanticsModel {
    private db: Datastore<TrackSemanticsDoc>
    private cache: Map<string, TrackSemanticsRecord> = new Map()
    private cacheHydrated = false

    constructor(dbDir: string = DB_DIR) {
        getDir(dbDir)
        this.db = new Datastore<TrackSemanticsDoc>({
            filename: path.resolve(dbDir, 'trackSemanticsModel'),
            autoload: true,
        })

        void this.db.ensureIndexAsync({ fieldName: 'musicId', unique: true })
        void this.db.ensureIndexAsync({ fieldName: 'primaryGenre' })

        if (process.env.NODE_ENV !== 'test') {
            this.db.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
        }
    }

    stopAutocompaction() {
        this.db.stopAutocompaction()
    }

    private async ensureLoaded(): Promise<void> {
        if (this.db.autoloadPromise) {
            await this.db.autoloadPromise
        }
        if (!this.cacheHydrated) {
            const rows = this.db.getAllData<TrackSemanticsDoc>()
            this.cache.clear()
            for (const row of rows) {
                if (row?.musicId) {
                    const { _id: _omit, ...clean } = row
                    this.cache.set(clean.musicId, clean)
                }
            }
            this.cacheHydrated = true
        }
    }

    async getByMusicId(musicId: string): Promise<TrackSemanticsRecord | null> {
        if (!musicId) return null
        await this.ensureLoaded()
        return this.cache.get(musicId) ?? null
    }

    async getAllMap(): Promise<Map<string, TrackSemanticsRecord>> {
        await this.ensureLoaded()
        return this.cache
    }

    async upsert(record: TrackSemanticsRecord): Promise<TrackSemanticsRecord> {
        await this.ensureLoaded()
        await this.db.updateAsync(
            { musicId: record.musicId },
            { $set: record },
            { upsert: true }
        )
        this.cache.set(record.musicId, record)
        return record
    }

    async bulkUpsert(
        records: TrackSemanticsRecord[],
        options: { preserveManual?: boolean } = {}
    ): Promise<{ upserted: number; skippedManual: number }> {
        await this.ensureLoaded()
        let upserted = 0
        let skippedManual = 0
        for (const record of records) {
            if (!record?.musicId) continue
            if (options.preserveManual && record.source !== 'manual') {
                const existing = this.cache.get(record.musicId)
                if (existing && existing.source === 'manual') {
                    skippedManual += 1
                    continue
                }
            }
            await this.db.updateAsync(
                { musicId: record.musicId },
                { $set: record },
                { upsert: true }
            )
            this.cache.set(record.musicId, record)
            upserted += 1
        }
        return { upserted, skippedManual }
    }

    async removeByMusicIds(musicIds: string[]): Promise<number> {
        await this.ensureLoaded()
        if (!musicIds.length) return 0
        const removed = await this.db.removeAsync(
            { musicId: { $in: musicIds } },
            { multi: true }
        )
        for (const id of musicIds) {
            this.cache.delete(id)
        }
        return removed
    }

    async replaceMusicId(oldId: string, newId: string): Promise<boolean> {
        await this.ensureLoaded()
        if (!oldId || !newId || oldId === newId) return false
        const existing = this.cache.get(oldId)
        if (!existing) return false
        const migrated: TrackSemanticsRecord = {
            ...existing,
            musicId: newId,
        }
        await this.db.updateAsync(
            { musicId: newId },
            { $set: migrated },
            { upsert: true }
        )
        await this.db.removeAsync({ musicId: oldId }, { multi: true })
        this.cache.delete(oldId)
        this.cache.set(newId, migrated)
        return true
    }

    async getCoverageStats(allMusics: Music[]): Promise<SemanticCoverageStats> {
        await this.ensureLoaded()
        let taggedTracks = 0
        let upToDateTracks = 0
        let staleTracks = 0
        let untaggedTracks = 0
        let manualTracks = 0
        let confidenceSum = 0
        let lowConfidenceTracks = 0
        const primaryGenreCounts: Record<string, number> = {}

        for (const music of allMusics) {
            const sem = this.cache.get(music.id)
            const status = classifyTrackSemanticStatus(music, sem)
            if (status === 'untagged' || !sem) {
                untaggedTracks += 1
                continue
            }
            taggedTracks += 1
            confidenceSum += sem.confidence
            primaryGenreCounts[sem.primaryGenre] = (primaryGenreCounts[sem.primaryGenre] ?? 0) + 1
            if (status === 'manual') {
                manualTracks += 1
                upToDateTracks += 1
            } else if (status === 'stale') {
                staleTracks += 1
            } else if (status === 'low_confidence') {
                lowConfidenceTracks += 1
                upToDateTracks += 1
            } else {
                upToDateTracks += 1
            }
        }

        return {
            totalTracks: allMusics.length,
            taggedTracks,
            upToDateTracks,
            staleTracks,
            untaggedTracks,
            manualTracks,
            avgConfidence:
                taggedTracks > 0 ? Math.round((confidenceSum / taggedTracks) * 1000) / 1000 : 0,
            lowConfidenceTracks,
            primaryGenreCounts,
        }
    }
}

export const trackSemanticsModel = new TrackSemanticsModel()
