import { DB_DIR } from '../utils/path'
import type { RecommendationScene } from '../types/analytics'
import { sanitizeUserId } from '../utils/analytics'
import { NeDbRepo } from './baseRepo'

export interface RecommendationSnapshotDoc {
    _id?: string
    snapshotId: string
    userId: string
    scene: RecommendationScene | string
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
    private snapshotsDb: NeDbRepo<RecommendationSnapshotDoc>
    private pinsDb: NeDbRepo<PinnedRecommendationDoc>

    constructor(dbDir: string = DB_DIR) {
        this.snapshotsDb = new NeDbRepo<RecommendationSnapshotDoc>(dbDir, 'recommendationSnapshotsModel', [
            { fieldName: 'snapshotId', unique: true },
            'userId',
        ])
        this.pinsDb = new NeDbRepo<PinnedRecommendationDoc>(dbDir, 'userPinnedRecommendationsModel', [
            { fieldName: 'pinKey', unique: true },
            'userId',
        ])
    }

    stopAutocompaction() {
        this.snapshotsDb.stopAutocompaction()
        this.pinsDb.stopAutocompaction()
    }

    private makeSnapshotId(userId: string, scene: string, snapshotKey: string): string {
        return `${userId}::${scene}::${snapshotKey}`
    }

    private makePinKey(userId: string, scene: RecommendationScene): string {
        return `${userId}::rec:${scene}`
    }

    async getSnapshot(
        rawUserId: string,
        scene: string,
        snapshotKey: string,
        now = Date.now()
    ): Promise<RecommendationSnapshotDoc | null> {
        const userId = sanitizeUserId(rawUserId)
        const snapshotId = this.makeSnapshotId(userId, scene, snapshotKey)
        const doc = await this.snapshotsDb.findOne({ snapshotId })
        if (!doc || doc.expiresAt <= now) return null
        return doc
    }

    async saveSnapshot(params: {
        userId: string
        scene: string
        snapshotKey: string
        musicIds: string[]
        songReasons: Record<string, string>
        seed: number
        generatedAt: number
        expiresAt: number
    }): Promise<RecommendationSnapshotDoc> {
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
        await this.snapshotsDb.update({ snapshotId }, { $set: doc }, { upsert: true })
        return doc
    }

    async pinScene(rawUserId: string, scene: RecommendationScene, now = Date.now()): Promise<PinnedRecommendationDoc> {
        const userId = sanitizeUserId(rawUserId)
        const pinKey = this.makePinKey(userId, scene)
        const existing = await this.pinsDb.findOne({ pinKey })
        if (existing) {
            return existing
        }
        const currentPins = await this.pinsDb.find({ userId })
        const doc: PinnedRecommendationDoc = {
            pinKey,
            userId,
            playlistId: `rec:${scene}`,
            scene,
            pinnedAt: now,
            sortOrder: currentPins.length,
        }
        await this.pinsDb.insert(doc)
        return doc
    }

    async unpinScene(rawUserId: string, scene: RecommendationScene): Promise<boolean> {
        const userId = sanitizeUserId(rawUserId)
        const pinKey = this.makePinKey(userId, scene)
        return (await this.pinsDb.remove({ pinKey }, { multi: true })) > 0
    }

    async getPinnedScenes(rawUserId: string): Promise<PinnedRecommendationDoc[]> {
        const userId = sanitizeUserId(rawUserId)
        return this.pinsDb.find({ userId }, { sort: { pinnedAt: 1 } })
    }
}

export const recommendationsModel = new RecommendationsModel()
