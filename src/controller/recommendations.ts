import type { Music } from '../types/Music'
import type { RecommendationScene, UnifiedPlaylist } from '../types/analytics'
import {
    PRIMARY_GENRE_LABELS_ZH,
    type AvailableGenreItem,
    type PrimaryGenre,
} from '../types/semantics'
import { libraryModel } from '../model/libraryModel'
import { PlayEventsModel, playEventsModel } from '../model/playEventsModel'
import {
    PinnedRecommendationDoc,
    RecommendationsModel,
    recommendationsModel,
} from '../model/recommendationsModel'
import { TrackSemanticsModel, trackSemanticsModel } from '../model/trackSemanticsModel'
import {
    generateDailyRecommendations,
    generateEnergyBoostRecommendations,
    generateGenreMixRecommendations,
    generateHiddenGemsRecommendations,
    generateRadioNextRecommendations,
    generateRediscoverRecommendations,
    generateTimeSlotRecommendations,
    generateTopPlayedRecommendations,
    generateUnheardExploreRecommendations,
    getAvailableGenres,
    getTimeSlotMeta,
    hashStringToSeed,
    RECOMMENDATION_SCENES,
    type RadioNextOptions,
    type ScoredCandidate,
    type TopPlayedRange,
} from '../utils/recommendations'

export interface RecommendationQueryOptions {
    localDate?: string
    localHour?: number
    range?: TopPlayedRange
    refresh?: boolean
    limit?: number
    includeSongs?: boolean
    now?: number
}

const TOP_PLAYED_RANGE_LABELS: Record<TopPlayedRange, string> = {
    '7d': '近 7 天',
    '30d': '近 30 天',
    all: '全部历史',
}

function resolveSnapshotKey(
    scene: RecommendationScene,
    localDate: string,
    slot: string,
    range: TopPlayedRange
): string {
    switch (scene) {
        case 'time_slot':
            return `${localDate}_${slot}`
        case 'top_played':
            return `${localDate}_${range}`
        default:
            return localDate
    }
}

function getDefaultLocalDate(now: number): string {
    const d = new Date(now)
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
}

function getSceneMeta(scene: RecommendationScene, localHour: number, range: TopPlayedRange): {
    name: string
    description: string
    refreshable: boolean
    ttlMs: number
} {
    switch (scene) {
        case 'daily':
            return {
                name: '每日推荐',
                description: '结合常听偏好、完播率与未听曲库，每日更新',
                refreshable: true,
                ttlMs: 24 * 60 * 60 * 1000,
            }
        case 'time_slot': {
            const slot = getTimeSlotMeta(localHour)
            return {
                name: slot.title,
                description: slot.subtitle,
                refreshable: true,
                ttlMs: 4 * 60 * 60 * 1000,
            }
        }
        case 'energy_boost':
            return {
                name: '能量充电',
                description: '节奏明快、高能提神的专属歌单，不影响常规时段偏好',
                refreshable: true,
                ttlMs: 12 * 60 * 60 * 1000,
            }
        case 'top_played': {
            const rangeText = TOP_PLAYED_RANGE_LABELS[range] ?? TOP_PLAYED_RANGE_LABELS['30d']
            return {
                name: '最近常听',
                description: `${rangeText}单曲循环与高完播热度榜`,
                refreshable: false,
                ttlMs: 60 * 1000,
            }
        }
        case 'rediscover':
            return {
                name: '久未重温',
                description: '曾经很爱听，但最近很久没再放起的歌',
                refreshable: true,
                ttlMs: 24 * 60 * 60 * 1000,
            }
        case 'unheard_explore':
            return {
                name: '探索未听曲库',
                description: '按常听歌手、专辑、流派与年代发掘曲库遗珠',
                refreshable: true,
                ttlMs: 24 * 60 * 60 * 1000,
            }
        case 'hidden_gems':
            return {
                name: '曲库遗珠',
                description: '盲盒漫游：发掘零播放、小众歌手与未曾偶遇的曲库宝藏',
                refreshable: true,
                ttlMs: 12 * 60 * 60 * 1000,
            }
    }
}

export class RecommendationsService {
    constructor(
        private readonly eventsStore: PlayEventsModel = playEventsModel,
        private readonly recStore: RecommendationsModel = recommendationsModel,
        private readonly musicLoader: () => Promise<Music[]> = () =>
            libraryModel.getMusicList(0, 100_000),
        private readonly semanticsStore: TrackSemanticsModel = trackSemanticsModel
    ) {}

    async getRecommendationPlaylist(
        userId: string,
        scene: RecommendationScene,
        options: RecommendationQueryOptions = {}
    ): Promise<UnifiedPlaylist> {
        const now = options.now ?? Date.now()
        const localDate = options.localDate?.trim() || getDefaultLocalDate(now)
        const localHour = Number.isFinite(options.localHour)
            ? ((Math.floor(options.localHour as number) % 24) + 24) % 24
            : new Date(now).getHours()
        const range: TopPlayedRange =
            options.range === '7d' || options.range === '30d' || options.range === 'all'
                ? options.range
                : '30d'
        const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? (scene === 'top_played' ? 30 : 20))))
        const includeSongs = options.includeSongs !== false

        const meta = getSceneMeta(scene, localHour, range)
        const slotMeta = getTimeSlotMeta(localHour)
        const snapshotKey = resolveSnapshotKey(scene, localDate, slotMeta.slot, range)

        const [allMusics, pins] = await Promise.all([
            this.musicLoader(),
            this.recStore.getPinnedScenes(userId),
        ])
        const musicMap = new Map(allMusics.map((m) => [m.id, m]))
        const pinDoc = pins.find((p) => p.scene === scene)

        let musicIds: string[] = []
        let songReasons: Record<string, string> = {}
        let generatedAt = now

        const existingSnapshot = !options.refresh
            ? await this.recStore.getSnapshot(userId, scene, snapshotKey, now)
            : null

        if (existingSnapshot) {
            musicIds = existingSnapshot.musicIds.filter((id) => musicMap.has(id)).slice(0, limit)
            songReasons = existingSnapshot.songReasons
            generatedAt = existingSnapshot.generatedAt
        } else {
            const [trackStats, recentEvents, semanticsMap] = await Promise.all([
                this.eventsStore.getUserTrackStats(userId),
                this.eventsStore.getUserEvents(userId, { since: now - 31 * 24 * 60 * 60 * 1000 }),
                this.semanticsStore.getAllMap(),
            ])

            const baseSeed = hashStringToSeed(`${userId}:${scene}:${snapshotKey}`)
            const seed = options.refresh
                ? (baseSeed ^ Math.floor(now % 0x7fffffff) ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0
                : baseSeed

            const ctx = {
                allMusics,
                trackStats,
                recentEvents,
                now,
                seed,
                localHour,
                limit,
                semanticsMap,
            }

            let scored: ScoredCandidate[] = []
            switch (scene) {
                case 'daily':
                    scored = generateDailyRecommendations(ctx)
                    break
                case 'top_played':
                    scored = generateTopPlayedRecommendations(ctx, range)
                    break
                case 'rediscover':
                    scored = generateRediscoverRecommendations(ctx)
                    break
                case 'time_slot':
                    scored = generateTimeSlotRecommendations(ctx)
                    break
                case 'energy_boost':
                    scored = generateEnergyBoostRecommendations(ctx)
                    break
                case 'unheard_explore':
                    scored = generateUnheardExploreRecommendations(ctx)
                    break
                case 'hidden_gems':
                    scored = generateHiddenGemsRecommendations(ctx)
                    break
            }

            musicIds = scored.map((c) => c.music.id)
            songReasons = Object.fromEntries(scored.map((c) => [c.music.id, c.reason]))
            generatedAt = now

            if (musicIds.length > 0) {
                await this.recStore.saveSnapshot({
                    userId,
                    scene,
                    snapshotKey,
                    musicIds,
                    songReasons,
                    seed,
                    generatedAt,
                    expiresAt: now + meta.ttlMs,
                })
            }
        }

        const songs = includeSongs
            ? musicIds.map((id) => musicMap.get(id)).filter((m): m is Music => Boolean(m))
            : undefined

        return {
            id: `rec:${scene}`,
            kind: 'recommended',
            scene,
            name: meta.name,
            description: meta.description,
            musicIds,
            ...(songs ? { songs } : {}),
            songReasons,
            pinned: Boolean(pinDoc),
            ...(pinDoc ? { pinnedAt: pinDoc.pinnedAt } : {}),
            refreshable: meta.refreshable,
            updatedAt: new Date(generatedAt).toISOString(),
        }
    }

    async getOverview(
        userId: string,
        options: { localDate?: string; localHour?: number; now?: number } = {}
    ): Promise<UnifiedPlaylist[]> {
        const now = options.now ?? Date.now()
        const localHour = Number.isFinite(options.localHour)
            ? ((Math.floor(options.localHour as number) % 24) + 24) % 24
            : new Date(now).getHours()
        const prioritizeEnergyBoost =
            localHour >= 22 || localHour <= 5 || (localHour >= 13 && localHour <= 16)
        const orderedScenes: RecommendationScene[] = prioritizeEnergyBoost
            ? RECOMMENDATION_SCENES
            : [
                  ...RECOMMENDATION_SCENES.filter((s) => s !== 'energy_boost'),
                  'energy_boost',
              ]

        const list = await Promise.all(
            orderedScenes.map((scene) =>
                this.getRecommendationPlaylist(userId, scene, {
                    ...options,
                    includeSongs: true,
                })
            )
        )
        return list
    }

    async getPinnedPlaylists(
        userId: string,
        options: { localDate?: string; localHour?: number; now?: number } = {}
    ): Promise<UnifiedPlaylist[]> {
        const pins: PinnedRecommendationDoc[] = await this.recStore.getPinnedScenes(userId)
        if (pins.length === 0) return []
        return Promise.all(
            pins.map((p) =>
                this.getRecommendationPlaylist(userId, p.scene, {
                    ...options,
                    includeSongs: true,
                })
            )
        )
    }

    async getAvailableGenres(userId: string): Promise<AvailableGenreItem[]> {
        const [allMusics, trackStats, semanticsMap] = await Promise.all([
            this.musicLoader(),
            this.eventsStore.getUserTrackStats(userId),
            this.semanticsStore.getAllMap(),
        ])
        return getAvailableGenres(allMusics, trackStats, semanticsMap)
    }

    async getGenreMixPlaylist(
        userId: string,
        genre: PrimaryGenre,
        options: RecommendationQueryOptions = {}
    ): Promise<UnifiedPlaylist> {
        const now = options.now ?? Date.now()
        const localDate = options.localDate?.trim() || getDefaultLocalDate(now)
        const localHour = Number.isFinite(options.localHour)
            ? ((Math.floor(options.localHour as number) % 24) + 24) % 24
            : new Date(now).getHours()
        const limit = Math.max(1, Math.min(50, Math.floor(options.limit ?? 20)))
        const includeSongs = options.includeSongs !== false

        const genreLabel = PRIMARY_GENRE_LABELS_ZH[genre] ?? genre
        const sceneKey = `genre:${genre}`
        const snapshotKey = localDate
        const ttlMs = 12 * 60 * 60 * 1000

        const allMusics = await this.musicLoader()
        const musicMap = new Map(allMusics.map((m) => [m.id, m]))

        let musicIds: string[] = []
        let songReasons: Record<string, string> = {}
        let generatedAt = now

        const existingSnapshot = !options.refresh
            ? await this.recStore.getSnapshot(userId, sceneKey, snapshotKey, now)
            : null

        if (existingSnapshot) {
            musicIds = existingSnapshot.musicIds.filter((id) => musicMap.has(id)).slice(0, limit)
            songReasons = existingSnapshot.songReasons
            generatedAt = existingSnapshot.generatedAt
        } else {
            const [trackStats, recentEvents, semanticsMap] = await Promise.all([
                this.eventsStore.getUserTrackStats(userId),
                this.eventsStore.getUserEvents(userId, { since: now - 31 * 24 * 60 * 60 * 1000 }),
                this.semanticsStore.getAllMap(),
            ])

            const baseSeed = hashStringToSeed(`${userId}:${sceneKey}:${snapshotKey}`)
            const seed = options.refresh
                ? (baseSeed ^ Math.floor(now % 0x7fffffff) ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0
                : baseSeed

            const scored = generateGenreMixRecommendations(
                {
                    allMusics,
                    trackStats,
                    recentEvents,
                    now,
                    seed,
                    localHour,
                    limit,
                    semanticsMap,
                },
                genre
            )

            musicIds = scored.map((c) => c.music.id)
            songReasons = Object.fromEntries(scored.map((c) => [c.music.id, c.reason]))
            generatedAt = now

            if (musicIds.length > 0) {
                await this.recStore.saveSnapshot({
                    userId,
                    scene: sceneKey,
                    snapshotKey,
                    musicIds,
                    songReasons,
                    seed,
                    generatedAt,
                    expiresAt: now + ttlMs,
                })
            }
        }

        const songs = includeSongs
            ? musicIds.map((id) => musicMap.get(id)).filter((m): m is Music => Boolean(m))
            : undefined

        return {
            id: `rec:genre:${genre}`,
            kind: 'recommended',
            name: `${genreLabel}精选`,
            description: `基于语义标签与你的历史口味定制的${genreLabel}歌单`,
            musicIds,
            ...(songs ? { songs } : {}),
            songReasons,
            pinned: false,
            refreshable: true,
            updatedAt: new Date(generatedAt).toISOString(),
        }
    }

    async getRadioNext(
        userId: string,
        options: RadioNextOptions & { localHour?: number; now?: number }
    ): Promise<{ songs: Music[]; songReasons: Record<string, string> }> {
        const now = options.now ?? Date.now()
        const localHour = Number.isFinite(options.localHour)
            ? ((Math.floor(options.localHour as number) % 24) + 24) % 24
            : new Date(now).getHours()

        const [allMusics, trackStats, recentEvents, semanticsMap] = await Promise.all([
            this.musicLoader(),
            this.eventsStore.getUserTrackStats(userId),
            this.eventsStore.getUserEvents(userId, { since: now - 2 * 60 * 60 * 1000 }),
            this.semanticsStore.getAllMap(),
        ])

        const seed =
            (hashStringToSeed(`${userId}:radio:${options.seedMusicIds.join(',')}`) ^
                Math.floor(now % 0x7fffffff) ^
                Math.floor(Math.random() * 0x7fffffff)) >>>
            0

        const scored = generateRadioNextRecommendations(
            {
                allMusics,
                trackStats,
                recentEvents,
                now,
                seed,
                localHour,
                limit: options.limit ?? 5,
                semanticsMap,
            },
            options
        )

        return {
            songs: scored.map((c) => c.music),
            songReasons: Object.fromEntries(scored.map((c) => [c.music.id, c.reason])),
        }
    }

    async pinScene(userId: string, scene: RecommendationScene) {
        return this.recStore.pinScene(userId, scene)
    }

    async unpinScene(userId: string, scene: RecommendationScene) {
        return this.recStore.unpinScene(userId, scene)
    }
}

export const recommendationsService = new RecommendationsService()
