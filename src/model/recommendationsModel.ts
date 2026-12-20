import path from 'path'
import Datastore from '@seald-io/nedb'
import { DB_DIR } from '../utils/path'
import { getDir } from '../utils/file'
import type { RecommendationScene } from '../types/analytics'
import { sanitizeUserId } from '../utils/analytics'

const AUTOCOMPACT_INTERVAL_MS = 30 * 60 * 1000

export interface RecommendationSnapshotDoc {
    _id?: string
    snapshotId: string
    userId: string
    scene: RecommendationScene
    snapshotKey: string
    musicIds: string[]
    songReasons: Record<string, string>
    seed: number
    generatedAt: number
    expiresAt: number
}

export interface PinnedRecommendationDoc {
    _id?: string
    pinKey: string
    userId: string
    playlistId: string
    scene: RecommendationScene
    pinnedAt: number
    sortOrder: number
}

export class RecommendationsModel {
    private snapshotsDb: Datastore<RecommendationSnapshotDoc>
    private pinsDb: Datastore<PinnedRecommendationDoc>

    constructor(dbDir: string = DB_DIR) {
        getDir(dbDir)
        this.snapshotsDb = new Datastore<RecommendationSnapshotDoc>({
            filename: path.resolve(dbDir, 'recommendationSnapshotsModel'),
            autoload: true,
        })
        this.pinsDb = new Datastore<PinnedRecommendationDoc>({
            filename: path.resolve(dbDir, 'userPinnedRecommendationsModel'),
            autoload: true,
        })

        void this.snapshotsDb.ensureIndexAsync({ fieldName: 'snapshotId', unique: true })
        void this.snapshotsDb.ensureIndexAsync({ fieldName: 'userId' })
        void this.pinsDb.ensureIndexAsync({ fieldName: 'pinKey', unique: true })
        void this.pinsDb.ensureIndexAsync({ fieldName: 'userId' })

        if (process.env.NODE_ENV !== 'test') {
            this.snapshotsDb.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
            this.pinsDb.setAutocompactionInterval(AUTOCOMPACT_INTERVAL_MS)
        }
    }

    stopAutocompaction() {
        this.snapshotsDb.stopAutocompaction()
        this.pinsDb.stopAutocompaction()
    }

    private async ensureLoaded(): Promise<void> {
        const waits: Promise<void>[] = []
        if (this.snapshotsDb.autoloadPromise) waits.push(this.snapshotsDb.autoloadPromise)
        if (this.pinsDb.autoloadPromise) waits.push(this.pinsDb.autoloadPromise)
        if (waits.length > 0) await Promise.all(waits)
    }

    private makeSnapshotId(userId: string, scene: RecommendationScene, snapshotKey: string): string {
        return `${userId}::${scene}::${snapshotKey}`
    }

    private makePinKey(userId: string, scene: RecommendationScene): string {
        return `${userId}::rec:${scene}`
    }

    async getSnapshot(
        rawUserId: string,
        scene: RecommendationScene,
        snapshotKey: string,
        now = Date.now()
    ): Promise<RecommendationSnapshotDoc | null> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const snapshotId = this.makeSnapshotId(userId, scene, snapshotKey)
        const doc = await this.snapshotsDb.findOneAsync<RecommendationSnapshotDoc>({ snapshotId })
        if (!doc || doc.expiresAt <= now) return null
        return doc
    }

    async saveSnapshot(params: {
        userId: string
        scene: RecommendationScene
        snapshotKey: string
        musicIds: string[]
        songReasons: Record<string, string>
        seed: number
        generatedAt: number
        expiresAt: number
    }): Promise<RecommendationSnapshotDoc> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(params.userId)
        const snapshotId = this.makeSnapshotId(userId, params.scene, params.snapshotKey)
        const doc: RecommendationSnapshotDoc = {
            snapshotId,
            userId,
            scene: params.scene,
            snapshotKey: params.snapshotKey,
            musicIds: params.musicIds,
            songReasons: params.songReasons,
            seed: params.seed,
            generatedAt: params.generatedAt,
            expiresAt: params.expiresAt,
        }
        await this.snapshotsDb.updateAsync({ snapshotId }, { $set: doc }, { upsert: true })
        return doc
    }

    async pinScene(rawUserId: string, scene: RecommendationScene, now = Date.now()): Promise<PinnedRecommendationDoc> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const pinKey = this.makePinKey(userId, scene)
        const existing = await this.pinsDb.findOneAsync<PinnedRecommendationDoc>({ pinKey })
        if (existing) {
            return existing
        }
        const currentPins = (await this.pinsDb.findAsync<PinnedRecommendationDoc>({ userId })) as PinnedRecommendationDoc[]
        const doc: PinnedRecommendationDoc = {
            pinKey,
            userId,
            playlistId: `rec:${scene}`,
            scene,
            pinnedAt: now,
            sortOrder: currentPins.length,
        }
        await this.pinsDb.insertAsync(doc)
        return doc
    }

    async unpinScene(rawUserId: string, scene: RecommendationScene): Promise<boolean> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const pinKey = this.makePinKey(userId, scene)
        const removed = await this.pinsDb.removeAsync({ pinKey }, { multi: true })
        return removed > 0
    }

    async getPinnedScenes(rawUserId: string): Promise<PinnedRecommendationDoc[]> {
        await this.ensureLoaded()
        const userId = sanitizeUserId(rawUserId)
        const rows = (await this.pinsDb
            .findAsync<PinnedRecommendationDoc>({ userId })
            .sort({ pinnedAt: 1 })
            .execAsync()) as unknown as PinnedRecommendationDoc[]
        return rows
    }
}

export const recommendationsModel = new RecommendationsModel()
