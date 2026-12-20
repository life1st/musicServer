import path from 'path'
import Datastore from '@seald-io/nedb'
import { DB_DIR } from '../utils/path'
import { getDir } from '../utils/file'
import type {
    HydratedPlayEvent,
    PlayEvent,
    PlayEventInput,
    UserTrackStats,
} from '../types/analytics'
import {
    aggregateTrackStatsFromEvents,
    MAX_BATCH_EVENTS,
    normalizePlayEventInput,
    sanitizeUserId,
} from '../utils/analytics'
import { libraryModel } from './libraryModel'

const AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000

export type PlayEventDoc = PlayEvent & { _id?: string }
export type UserTrackStatsDoc = UserTrackStats & { _id?: string; statsKey: string }

export interface BatchIngestResult {
    acceptedIds: string[]
    duplicateIds: string[]
    ignoredIds: string[]
    invalidCount: number
}

export class PlayEventsModel {
    private eventsDb: Datastore<PlayEventDoc>
    private statsDb: Datastore<UserTrackStatsDoc>

    constructor(dbDir: string = DB_DIR) {
        getDir(dbDir)
        this.eventsDb = new Datastore<PlayEventDoc>({
            filename: path.resolve(dbDir, 'playEventsModel'),
            autoload: true,
        })
        this.statsDb = new Datastore<UserTrackStatsDoc>({
            filename: path.resolve(dbDir, 'userTrackStatsModel'),
            autoload: true,
        })

        void this.eventsDb.ensureIndexAsync({ fieldName: 'id', unique: true })
        void this.eventsDb.ensureIndexAsync({ fieldName: 'userId' })
        void this.eventsDb.ensureIndexAsync({ fieldName: 'musicId' })
        void this.eventsDb.ensureIndexAsync({ fieldName: 'startedAt' })
        void this.statsDb.ensureIndexAsync({ fieldName: 'statsKey', unique: true })
        void this.statsDb.ensureIndexAsync({ fieldName: 'userId' })

        if (process.env.NODE_ENV !== 'test') {
            this.eventsDb.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
            this.statsDb.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
        }
    }

    stopAutocompaction() {
        this.eventsDb.stopAutocompaction()
        this.statsDb.stopAutocompaction()
    }

    private async ensureLoaded(): Promise<void> {
        const waits: Promise<void>[] = []
        if (this.eventsDb.autoloadPromise) waits.push(this.eventsDb.autoloadPromise)
        if (this.statsDb.autoloadPromise) waits.push(this.statsDb.autoloadPromise)
        if (waits.length > 0) {
            await Promise.all(waits)
        }
    }

    private makeStatsKey(userId: string, musicId: string): string {
        return `${userId}::${musicId}`
    }

    private async rebuildTrackStats(userId: string, musicId: string): Promise<void> {
        const rows = (await this.eventsDb.findAsync<PlayEventDoc>({ userId, musicId })) as PlayEventDoc[]
        const statsKey = this.makeStatsKey(userId, musicId)
        const aggregated = aggregateTrackStatsFromEvents(userId, musicId, rows)
        if (!aggregated) {
            await this.statsDb.removeAsync({ statsKey }, { multi: true })
            return
        }
        await this.statsDb.updateAsync(
            { statsKey },
            { $set: { ...aggregated, statsKey } },
            { upsert: true }
        )
    }

    async ingestBatch(rawUserId: string, rawInputs: unknown[]): Promise<BatchIngestResult> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const acceptedIds: string[] = []
        const duplicateIds: string[] = []
        const ignoredIds: string[] = []
        let invalidCount = 0

        const slice = Array.isArray(rawInputs) ? rawInputs.slice(0, MAX_BATCH_EVENTS) : []
        const touchedMusicIds = new Set<string>()
        const seenInBatch = new Set<string>()
        const now = Date.now()

        for (const item of slice) {
            const normalized = normalizePlayEventInput(item as Partial<PlayEventInput>, userId, now)
            if (normalized.status === 'invalid') {
                invalidCount += 1
                continue
            }
            if (normalized.status === 'ignored') {
                ignoredIds.push(normalized.clientEventId)
                continue
            }

            const { event } = normalized
            if (seenInBatch.has(event.clientEventId)) {
                duplicateIds.push(event.clientEventId)
                continue
            }
            seenInBatch.add(event.clientEventId)

            const existing = await this.eventsDb.findOneAsync<PlayEventDoc>({
                userId,
                clientEventId: event.clientEventId,
            })
            if (existing) {
                duplicateIds.push(event.clientEventId)
                continue
            }

            await this.eventsDb.insertAsync(event)
            acceptedIds.push(event.clientEventId)
            touchedMusicIds.add(event.musicId)
        }

        for (const musicId of touchedMusicIds) {
            await this.rebuildTrackStats(userId, musicId)
        }

        return {
            acceptedIds,
            duplicateIds,
            ignoredIds,
            invalidCount,
        }
    }

    async listEvents(
        rawUserId: string,
        options: {
            page?: number
            limit?: number
            musicId?: string
            hydrate?: boolean
        } = {}
    ): Promise<{ list: HydratedPlayEvent[]; total: number; page: number; limit: number }> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const page = Math.max(0, Math.floor(options.page ?? 0))
        const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 30)))

        const query: Record<string, unknown> = { userId }
        if (options.musicId && options.musicId.trim()) {
            query.musicId = options.musicId.trim()
        }

        const total = await this.eventsDb.countAsync(query)
        const rows = (await this.eventsDb
            .findAsync<PlayEventDoc>(query)
            .sort({ startedAt: -1 })
            .skip(page * limit)
            .limit(limit)
            .execAsync()) as unknown as PlayEventDoc[]

        const cleanRows: PlayEvent[] = rows.map(({ _id, ...rest }) => rest)
        if (options.hydrate === false || cleanRows.length === 0) {
            return { list: cleanRows, total, page, limit }
        }

        const musicIds = Array.from(new Set(cleanRows.map((e) => e.musicId)))
        const musics = await libraryModel.getMusicListBy({ ids: musicIds })
        const musicMap = new Map(musics.map((m) => [m.id, m]))

        const hydrated: HydratedPlayEvent[] = cleanRows.map((evt) => ({
            ...evt,
            music: musicMap.get(evt.musicId) ?? null,
        }))

        return { list: hydrated, total, page, limit }
    }

    async deleteEvent(rawUserId: string, eventId: string): Promise<boolean> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const existing = await this.eventsDb.findOneAsync<PlayEventDoc>({ id: eventId, userId })
        if (!existing) return false

        const removed = await this.eventsDb.removeAsync({ id: eventId, userId }, { multi: false })
        if (removed > 0) {
            await this.rebuildTrackStats(userId, existing.musicId)
            return true
        }
        return false
    }

    async clearEvents(
        rawUserId: string,
        options: { before?: number; all?: boolean } = {}
    ): Promise<number> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)

        if (options.all) {
            const removed = await this.eventsDb.removeAsync({ userId }, { multi: true })
            await this.statsDb.removeAsync({ userId }, { multi: true })
            return removed
        }

        if (typeof options.before === 'number' && Number.isFinite(options.before)) {
            const query = { userId, startedAt: { $lt: options.before } }
            const toDelete = (await this.eventsDb.findAsync<PlayEventDoc>(query)) as PlayEventDoc[]
            if (toDelete.length === 0) return 0

            const affectedMusicIds = Array.from(new Set(toDelete.map((e) => e.musicId)))
            const removed = await this.eventsDb.removeAsync(query, { multi: true })
            for (const musicId of affectedMusicIds) {
                await this.rebuildTrackStats(userId, musicId)
            }
            return removed
        }

        return 0
    }

    async getUserTrackStats(rawUserId: string): Promise<UserTrackStats[]> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const rows = (await this.statsDb.findAsync<UserTrackStatsDoc>({ userId })) as UserTrackStatsDoc[]
        return rows.map(({ _id, statsKey, ...rest }) => rest)
    }

    async getUserEvents(
        rawUserId: string,
        options: { since?: number; until?: number } = {}
    ): Promise<PlayEvent[]> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const query: Record<string, unknown> = { userId }
        const startedAtCond: Record<string, number> = {}
        if (typeof options.since === 'number' && Number.isFinite(options.since)) {
            startedAtCond.$gte = options.since
        }
        if (typeof options.until === 'number' && Number.isFinite(options.until)) {
            startedAtCond.$lte = options.until
        }
        if (Object.keys(startedAtCond).length > 0) {
            query.startedAt = startedAtCond
        }
        const rows = (await this.eventsDb
            .findAsync<PlayEventDoc>(query)
            .sort({ startedAt: -1 })
            .execAsync()) as unknown as PlayEventDoc[]
        return rows.map(({ _id, ...rest }) => rest)
    }
}

export const playEventsModel = new PlayEventsModel()
