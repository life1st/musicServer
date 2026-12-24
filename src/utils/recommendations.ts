import type { Music } from '../types/Music'
import type {
    PlayEvent,
    RecommendationScene,
    UserTrackStats,
} from '../types/analytics'
import {
    PRIMARY_GENRE_LABELS_ZH,
    SUB_GENRE_LABELS_ZH,
    type AvailableGenreItem,
    type PrimaryGenre,
    type TrackSemanticsRecord,
} from '../types/semantics'
import {
    buildUserSemanticProfile,
    computeProfileMatchScore,
    computeTrackSemanticSimilarity,
    getSceneSemanticFit,
    getTimeSlotSemanticFit,
    resolvePrimaryGenreFromRaw,
} from './semantics'

export type TimeSlotKey = 'morning' | 'afternoon' | 'evening' | 'late_night'
export type TopPlayedRange = '7d' | '30d' | 'all'

export interface TimeSlotMeta {
    slot: TimeSlotKey
    title: string
    subtitle: string
    hours: number[]
}

export interface ScoredCandidate {
    music: Music
    score: number
    reason: string
}

export interface RecommendationContext {
    allMusics: Music[]
    trackStats: UserTrackStats[]
    recentEvents: PlayEvent[]
    now: number
    seed: number
    localHour: number
    limit?: number
    semanticsMap?: Map<string, TrackSemanticsRecord>
}

export const RECOMMENDATION_SCENES: RecommendationScene[] = [
    'daily',
    'time_slot',
    'energy_boost',
    'top_played',
    'rediscover',
    'unheard_explore',
    'hidden_gems',
]

export function isRecommendationScene(value: string): value is RecommendationScene {
    return (RECOMMENDATION_SCENES as string[]).includes(value)
}

export function getTimeSlotMeta(localHour: number): TimeSlotMeta {
    const h = ((Math.floor(localHour) % 24) + 24) % 24
    if (h >= 6 && h <= 10) {
        return {
            slot: 'morning',
            title: '清晨通勤',
            subtitle: '伴随早间节奏开启一天',
            hours: [6, 7, 8, 9, 10],
        }
    }
    if (h >= 11 && h <= 17) {
        return {
            slot: 'afternoon',
            title: '午间工作',
            subtitle: '专注时刻的顺耳陪伴',
            hours: [11, 12, 13, 14, 15, 16, 17],
        }
    }
    if (h >= 18 && h <= 21) {
        return {
            slot: 'evening',
            title: '傍晚放松',
            subtitle: '卸下疲惫的轻松旋律',
            hours: [18, 19, 20, 21],
        }
    }
    return {
        slot: 'late_night',
        title: '深夜静听',
        subtitle: '夜深人静时的专属歌单',
        hours: [22, 23, 0, 1, 2, 3, 4, 5],
    }
}

export function hashStringToSeed(input: string): number {
    let hash = 2166136261
    for (let i = 0; i < input.length; i += 1) {
        hash ^= input.charCodeAt(i)
        hash = Math.imul(hash, 16777619)
    }
    return hash >>> 0
}

export function createSeededRng(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) >>> 0
        let t = Math.imul(state ^ (state >>> 15), 1 | state)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

function normKey(v?: string): string {
    return (v || '').trim().toLowerCase()
}

function parseYear(v?: string): number | null {
    if (!v) return null
    const m = /(\d{4})/.exec(v)
    if (!m) return null
    const n = Number(m[1])
    return n >= 1900 && n <= 2100 ? n : null
}

/**
 * 歌手/专辑打散：同歌手最多 maxPerArtist 首且尽量不连续，同专辑最多 maxPerAlbum 首。
 */
export function diversifyCandidates(
    sorted: ScoredCandidate[],
    limit: number,
    maxPerArtist = 3,
    maxPerAlbum = 2
): ScoredCandidate[] {
    const result: ScoredCandidate[] = []
    const artistCounts = new Map<string, number>()
    const albumCounts = new Map<string, number>()
    const usedIds = new Set<string>()
    const pool = [...sorted]

    while (result.length < limit && pool.length > 0) {
        const lastArtist = result.length > 0 ? normKey(result[result.length - 1].music.artist) : ''
        let chosenIdx = -1

        // Pass 1: respect all caps AND avoid consecutive same artist
        for (let i = 0; i < pool.length; i += 1) {
            const c = pool[i]
            if (usedIds.has(c.music.id)) continue
            const aKey = normKey(c.music.artist)
            const albKey = normKey(c.music.albumId || c.music.album)
            if (aKey && (artistCounts.get(aKey) ?? 0) >= maxPerArtist) continue
            if (albKey && (albumCounts.get(albKey) ?? 0) >= maxPerAlbum) continue
            if (aKey && aKey === lastArtist) continue
            chosenIdx = i
            break
        }

        // Pass 2: relax consecutive artist constraint while keeping caps
        if (chosenIdx === -1) {
            for (let i = 0; i < pool.length; i += 1) {
                const c = pool[i]
                if (usedIds.has(c.music.id)) continue
                const aKey = normKey(c.music.artist)
                const albKey = normKey(c.music.albumId || c.music.album)
                if (aKey && (artistCounts.get(aKey) ?? 0) >= maxPerArtist) continue
                if (albKey && (albumCounts.get(albKey) ?? 0) >= maxPerAlbum) continue
                chosenIdx = i
                break
            }
        }

        // Pass 3: fallback to any remaining track when library is very small
        if (chosenIdx === -1) {
            chosenIdx = pool.findIndex((c) => !usedIds.has(c.music.id))
            if (chosenIdx === -1) break
        }

        const [picked] = pool.splice(chosenIdx, 1)
        usedIds.add(picked.music.id)
        const aKey = normKey(picked.music.artist)
        const albKey = normKey(picked.music.albumId || picked.music.album)
        if (aKey) artistCounts.set(aKey, (artistCounts.get(aKey) ?? 0) + 1)
        if (albKey) albumCounts.set(albKey, (albumCounts.get(albKey) ?? 0) + 1)
        result.push(picked)
    }

    return result
}

function buildPreferenceMaps(allMusics: Music[], trackStats: UserTrackStats[]) {
    const musicMap = new Map(allMusics.map((m) => [m.id, m]))
    const statsMap = new Map(trackStats.map((s) => [s.musicId, s]))
    const artistAffinity = new Map<string, number>()
    const albumAffinity = new Map<string, number>()
    const genreAffinity = new Map<string, number>()
    const yearWeights: Array<{ year: number; weight: number }> = []

    let totalEffectivePlays = 0
    for (const s of trackStats) {
        totalEffectivePlays += s.totalPlayCount
        const music = musicMap.get(s.musicId)
        if (!music) continue
        const weight = Math.max(
            0,
            s.totalPlayCount * (0.5 + s.avgCompletionRate * 0.5) - s.quickSkipCount * 0.4
        )
        if (weight <= 0) continue

        const aKey = normKey(music.artist)
        if (aKey) artistAffinity.set(aKey, (artistAffinity.get(aKey) ?? 0) + weight)
        const albKey = normKey(music.albumId || music.album)
        if (albKey) albumAffinity.set(albKey, (albumAffinity.get(albKey) ?? 0) + weight)
        const gKey = normKey(music.genre)
        if (gKey) genreAffinity.set(gKey, (genreAffinity.get(gKey) ?? 0) + weight)
        const y = parseYear(music.year)
        if (y !== null) yearWeights.push({ year: y, weight })
    }

    let preferredYear: number | null = null
    if (yearWeights.length > 0) {
        let sumW = 0
        let sumY = 0
        for (const item of yearWeights) {
            sumW += item.weight
            sumY += item.year * item.weight
        }
        if (sumW > 0) preferredYear = Math.round(sumY / sumW)
    }

    return {
        musicMap,
        statsMap,
        artistAffinity,
        albumAffinity,
        genreAffinity,
        preferredYear,
        totalEffectivePlays,
    }
}

function coldStartSample(allMusics: Music[], limit: number, seed: number, reason: string): ScoredCandidate[] {
    const rng = createSeededRng(seed)
    const candidates: ScoredCandidate[] = allMusics.map((music) => ({
        music,
        score: rng(),
        reason,
    }))
    candidates.sort((a, b) => b.score - a.score)
    return diversifyCandidates(candidates, limit, 2, 1)
}

export function generateDailyRecommendations(ctx: RecommendationContext): ScoredCandidate[] {
    const limit = ctx.limit ?? 20
    if (ctx.allMusics.length === 0) return []

    const prefs = buildPreferenceMaps(ctx.allMusics, ctx.trackStats)
    if (prefs.totalEffectivePlays < 5) {
        return coldStartSample(ctx.allMusics, limit, ctx.seed, '曲库初探')
    }

    const semanticProfile = buildUserSemanticProfile(ctx.trackStats, ctx.semanticsMap)
    const rng = createSeededRng(ctx.seed)
    const dayMs = 24 * 60 * 60 * 1000
    const halfLifeMs = 14 * dayMs

    const corePool: ScoredCandidate[] = []
    const rediscoverPool: ScoredCandidate[] = []
    const explorePool: ScoredCandidate[] = []

    for (const music of ctx.allMusics) {
        const s = prefs.statsMap.get(music.id)
        const jitter = rng() * 0.35

        if (s && s.totalPlayCount > 0) {
            const lastEff = s.lastEffectivePlayedAt ?? s.lastPlayedAt
            const ageMs = Math.max(0, ctx.now - lastEff)
            const dormantDays = Math.floor(ageMs / dayMs)

            // 久未重温桶（20%）
            if (dormantDays >= 14 && (s.totalPlayCount >= 2 || s.avgCompletionRate >= 0.75)) {
                const score =
                    (s.totalPlayCount * (0.6 + s.avgCompletionRate * 0.4) - s.quickSkipCount * 0.5) *
                        Math.log(1 + dormantDays) +
                    jitter
                if (score > 0) {
                    rediscoverPool.push({
                        music,
                        score,
                        reason: `已 ${dormantDays} 天未重温`,
                    })
                }
            }

            // 核心偏好桶（40%），排除 24h 内刚听过的歌
            if (ageMs >= dayMs) {
                const decay = Math.pow(0.5, ageMs / halfLifeMs)
                const score =
                    (s.totalPlayCount * decay +
                        s.avgCompletionRate * 1.6 -
                        s.quickSkipCount * 0.9) +
                    jitter
                if (score > 0) {
                    const pct = Math.round(s.avgCompletionRate * 100)
                    corePool.push({
                        music,
                        score,
                        reason: pct >= 85 ? `完播率 ${pct}%` : '近期常听',
                    })
                }
            }
        } else if (!s || s.quickSkipCount < 2) {
            // 关联探索桶（40%）：融合语义标签画像与歌手/专辑/年代信号
            const aScore = prefs.artistAffinity.get(normKey(music.artist)) ?? 0
            const albScore = prefs.albumAffinity.get(normKey(music.albumId || music.album)) ?? 0
            const gScore = prefs.genreAffinity.get(normKey(music.genre)) ?? 0
            const sem = ctx.semanticsMap?.get(music.id)
            const semMatch =
                sem && semanticProfile.totalWeight > 0
                    ? computeProfileMatchScore(sem, semanticProfile)
                    : { score: 0 }
            const y = parseYear(music.year)
            const yBonus =
                prefs.preferredYear !== null && y !== null && Math.abs(y - prefs.preferredYear) <= 3
                    ? 1.0
                    : 0
            const total =
                Math.min(3, aScore * 0.6) +
                Math.min(2.5, albScore * 0.5) +
                (semMatch.score > 0 ? Math.min(3.2, semMatch.score) : Math.min(1.5, gScore * 0.3)) +
                yBonus +
                jitter * 2

            let reason = '发现曲库好歌'
            if (semMatch.reason && semMatch.score >= 1.2 && aScore === 0) {
                reason = semMatch.reason
            } else if (aScore > 0) {
                reason = '常听歌手新作/遗珠'
            } else if (albScore > 0) {
                reason = '常听专辑同辑曲目'
            } else if (semMatch.reason) {
                reason = semMatch.reason
            } else if (gScore > 0) {
                reason = '符合你的流派偏好'
            }
            explorePool.push({ music, score: total, reason })
        }
    }

    corePool.sort((a, b) => b.score - a.score)
    rediscoverPool.sort((a, b) => b.score - a.score)
    explorePool.sort((a, b) => b.score - a.score)

    const targetCore = Math.round(limit * 0.4)
    const targetRediscover = Math.round(limit * 0.2)
    const targetExplore = limit - targetCore - targetRediscover

    const pickedIds = new Set<string>()
    const merged: ScoredCandidate[] = []
    const takeFrom = (pool: ScoredCandidate[], count: number) => {
        let taken = 0
        for (const item of pool) {
            if (taken >= count) break
            if (pickedIds.has(item.music.id)) continue
            pickedIds.add(item.music.id)
            merged.push(item)
            taken += 1
        }
    }

    takeFrom(corePool, targetCore)
    takeFrom(rediscoverPool, targetRediscover)
    takeFrom(explorePool, targetExplore)
    // 补齐不足数量
    takeFrom(corePool, limit)
    takeFrom(explorePool, limit)
    takeFrom(rediscoverPool, limit)

    if (merged.length < limit) {
        const fallback = coldStartSample(ctx.allMusics, limit, ctx.seed ^ 0x9e3779b9, '曲库精选')
        takeFrom(fallback, limit - merged.length)
    }

    return diversifyCandidates(merged, limit, 3, 2)
}

export function generateTopPlayedRecommendations(
    ctx: RecommendationContext,
    range: TopPlayedRange = '30d'
): ScoredCandidate[] {
    const limit = ctx.limit ?? 30
    const musicMap = new Map(ctx.allMusics.map((m) => [m.id, m]))
    const candidates: ScoredCandidate[] = []

    if (range === 'all') {
        for (const s of ctx.trackStats) {
            if (s.totalPlayCount <= 0) continue
            const music = musicMap.get(s.musicId)
            if (!music) continue
            const score =
                s.totalPlayCount * 1.0 +
                s.completeCount * 0.4 +
                (s.totalPlayedMs / 180_000) * 0.2 -
                s.quickSkipCount * 0.5
            candidates.push({
                music,
                score,
                reason: `累计播放 ${s.totalPlayCount} 次`,
            })
        }
    } else {
        const windowMs = (range === '7d' ? 7 : 30) * 24 * 60 * 60 * 1000
        const cutoff = ctx.now - windowMs
        const agg = new Map<
            string,
            { plays: number; completes: number; playedMs: number; skips: number; lastAt: number }
        >()
        for (const evt of ctx.recentEvents) {
            if (evt.startedAt < cutoff) continue
            const cur = agg.get(evt.musicId) ?? {
                plays: 0,
                completes: 0,
                playedMs: 0,
                skips: 0,
                lastAt: 0,
            }
            if (evt.isEffectivePlay) cur.plays += 1
            if (evt.endReason === 'completed') cur.completes += 1
            if (evt.isQuickSkip) cur.skips += 1
            cur.playedMs += evt.playedMs
            if (evt.startedAt > cur.lastAt) cur.lastAt = evt.startedAt
            agg.set(evt.musicId, cur)
        }
        const label = range === '7d' ? '近 7 天' : '近 30 天'
        for (const [musicId, st] of agg.entries()) {
            if (st.plays <= 0) continue
            const music = musicMap.get(musicId)
            if (!music) continue
            const score =
                st.plays * 1.0 +
                st.completes * 0.4 +
                (st.playedMs / 180_000) * 0.2 -
                st.skips * 0.5 +
                st.lastAt / 1e15
            candidates.push({
                music,
                score,
                reason: `${label}播放 ${st.plays} 次`,
            })
        }
    }

    candidates.sort((a, b) => b.score - a.score)
    return candidates.slice(0, limit)
}

export function generateRediscoverRecommendations(ctx: RecommendationContext): ScoredCandidate[] {
    const limit = ctx.limit ?? 20
    const musicMap = new Map(ctx.allMusics.map((m) => [m.id, m]))
    const dayMs = 24 * 60 * 60 * 1000
    const rng = createSeededRng(ctx.seed)

    const collect = (minDormantDays: number): ScoredCandidate[] => {
        const list: ScoredCandidate[] = []
        for (const s of ctx.trackStats) {
            const qualified =
                s.totalPlayCount >= 3 || (s.avgCompletionRate >= 0.75 && s.totalPlayCount >= 2)
            if (!qualified) continue
            const music = musicMap.get(s.musicId)
            if (!music) continue
            const lastEff = s.lastEffectivePlayedAt ?? s.lastPlayedAt
            const dormantDays = Math.floor(Math.max(0, ctx.now - lastEff) / dayMs)
            if (dormantDays < minDormantDays) continue
            const affinity = Math.max(
                0.1,
                s.totalPlayCount * Math.max(0.4, s.avgCompletionRate) - s.quickSkipCount * 0.4
            )
            const score = affinity * Math.log(1 + dormantDays) + rng() * 0.25
            list.push({
                music,
                score,
                reason: `已 ${dormantDays} 天未重温`,
            })
        }
        list.sort((a, b) => b.score - a.score)
        return list
    }

    let pool = collect(21)
    if (pool.length < Math.min(8, limit)) {
        pool = collect(7)
    }
    return diversifyCandidates(pool, limit, 3, 2)
}

export function generateTimeSlotRecommendations(ctx: RecommendationContext): ScoredCandidate[] {
    const limit = ctx.limit ?? 20
    if (ctx.allMusics.length === 0) return []

    const slotMeta = getTimeSlotMeta(ctx.localHour)
    const prefs = buildPreferenceMaps(ctx.allMusics, ctx.trackStats)
    const rng = createSeededRng(ctx.seed)

    let totalSlotPlays = 0
    const slotCandidates: ScoredCandidate[] = []
    const slotArtistAffinity = new Map<string, number>()
    const slotSeedSemantics: Array<{ sem: TrackSemanticsRecord; weight: number }> = []

    for (const s of ctx.trackStats) {
        if (s.totalPlayCount <= 0) continue
        const music = prefs.musicMap.get(s.musicId)
        if (!music) continue
        let slotPlays = 0
        for (const h of slotMeta.hours) {
            slotPlays += s.hourBuckets[h] ?? 0
        }
        if (slotPlays <= 0) continue
        totalSlotPlays += slotPlays

        const sem = ctx.semanticsMap?.get(music.id)
        const slotFit = sem ? getTimeSlotSemanticFit(sem, slotMeta.slot) : 0
        const ratio = slotPlays / Math.max(1, s.totalPlayCount)
        const score =
            slotPlays * (0.6 + ratio) +
            s.avgCompletionRate -
            s.quickSkipCount * 0.6 +
            slotFit * 1.2 +
            rng() * 0.3
        slotCandidates.push({
            music,
            score,
            reason: `${slotMeta.title}常听`,
        })
        const aKey = normKey(music.artist)
        if (aKey) slotArtistAffinity.set(aKey, (slotArtistAffinity.get(aKey) ?? 0) + slotPlays)
        if (sem && slotFit >= -0.3) {
            slotSeedSemantics.push({ sem, weight: slotPlays * Math.max(0.3, sem.confidence) })
        }
    }

    if (totalSlotPlays < 10) {
        // 冷启动兜底：全局高完播 + 轻度随机探索（有语义标签时按时段氛围加权）
        const fallback = generateDailyRecommendations({ ...ctx, limit })
        if (ctx.semanticsMap && ctx.semanticsMap.size > 0) {
            const rescored = fallback
                .map((c) => {
                    const sem = ctx.semanticsMap?.get(c.music.id)
                    const fit = sem ? getTimeSlotSemanticFit(sem, slotMeta.slot) : 0
                    return {
                        ...c,
                        score: c.score + fit * 1.5,
                        reason:
                            fit >= 0.8
                                ? `${slotMeta.title}氛围契合`
                                : totalSlotPlays === 0
                                    ? `正在学习你的${slotMeta.title}偏好`
                                    : c.reason,
                    }
                })
                .sort((a, b) => b.score - a.score)
            return diversifyCandidates(rescored, limit, 3, 2)
        }
        return fallback.map((c) => ({
            ...c,
            reason: totalSlotPlays === 0 ? `正在学习你的${slotMeta.title}偏好` : c.reason,
        }))
    }

    slotCandidates.sort((a, b) => b.score - a.score)
    const directTarget = Math.round(limit * 0.7)
    const picked = new Set<string>()
    const merged: ScoredCandidate[] = []

    for (const c of slotCandidates) {
        if (merged.length >= directTarget) break
        picked.add(c.music.id)
        merged.push(c)
    }

    // 30% 扩展：优先跨歌手语义相似 + 时段氛围契合，回退至同歌手扩展
    const topSlotSeeds = slotSeedSemantics.sort((a, b) => b.weight - a.weight).slice(0, 8)
    const expandPool: ScoredCandidate[] = []
    for (const music of ctx.allMusics) {
        if (picked.has(music.id)) continue
        const s = prefs.statsMap.get(music.id)
        if (s && s.quickSkipCount >= 2) continue

        const aScore = slotArtistAffinity.get(normKey(music.artist)) ?? 0
        const sem = ctx.semanticsMap?.get(music.id)
        if (sem && topSlotSeeds.length > 0) {
            const slotFit = getTimeSlotSemanticFit(sem, slotMeta.slot)
            // Skip clearly mismatched energy/scene tracks (e.g. E5 dance track at late_night)
            if (slotFit < -0.5) continue
            let bestSim = 0
            for (const seed of topSlotSeeds) {
                const sim = computeTrackSemanticSimilarity(sem, seed.sem)
                if (sim > bestSim) bestSim = sim
            }
            if (bestSim >= 0.45 || aScore > 0) {
                const combined =
                    bestSim * 3.0 * Math.max(0.3, sem.confidence) +
                    slotFit * 1.4 +
                    Math.min(1.5, aScore * 0.3) +
                    rng() * 0.4
                const firstSub = sem.subGenres[0]
                const subLabel = firstSub ? SUB_GENRE_LABELS_ZH[firstSub] : undefined
                expandPool.push({
                    music,
                    score: combined,
                    reason:
                        bestSim >= 0.55 && subLabel
                            ? `${slotMeta.title} · ${subLabel}`
                            : `${slotMeta.title}相似风格`,
                })
            }
            continue
        }

        if (aScore <= 0) continue
        expandPool.push({
            music,
            score: aScore + rng() * 0.5,
            reason: `${slotMeta.title}相似风格`,
        })
    }
    expandPool.sort((a, b) => b.score - a.score)
    for (const c of expandPool) {
        if (merged.length >= limit) break
        picked.add(c.music.id)
        merged.push(c)
    }
    for (const c of slotCandidates) {
        if (merged.length >= limit) break
        if (picked.has(c.music.id)) continue
        picked.add(c.music.id)
        merged.push(c)
    }

    return diversifyCandidates(merged, limit, 3, 2)
}

export function generateEnergyBoostRecommendations(ctx: RecommendationContext): ScoredCandidate[] {
    const limit = ctx.limit ?? 20
    if (ctx.allMusics.length === 0) return []

    const prefs = buildPreferenceMaps(ctx.allMusics, ctx.trackStats)
    const semanticProfile = buildUserSemanticProfile(ctx.trackStats, ctx.semanticsMap)
    const rng = createSeededRng(ctx.seed)

    if (!ctx.semanticsMap || ctx.semanticsMap.size === 0) {
        return generateDailyRecommendations({ ...ctx, limit }).map((c) => ({
            ...c,
            reason: '完成语义打标后将更精准匹配节奏与能量',
        }))
    }

    const mainCandidates: ScoredCandidate[] = []
    const seedSemantics: Array<{ sem: TrackSemanticsRecord; weight: number }> = []

    for (const music of ctx.allMusics) {
        const s = prefs.statsMap.get(music.id)
        if (s && s.quickSkipCount >= 2) continue

        const sem = ctx.semanticsMap.get(music.id)
        if (!sem) continue

        const fit = getSceneSemanticFit(sem, 'energy_boost')
        if (fit <= 0) continue

        const behaviorScore = s
            ? Math.min(
                  3.5,
                  Math.log1p(s.totalPlayCount) * (0.7 + 0.6 * s.avgCompletionRate) -
                      s.quickSkipCount * 0.5
              )
            : 0
        const artistAff = Math.min(1.5, (prefs.artistAffinity.get(normKey(music.artist)) ?? 0) * 0.2)
        const profileMatch = semanticProfile
            ? computeProfileMatchScore(sem, semanticProfile).score * 0.6
            : 0
        const score = fit * 1.6 + behaviorScore + artistAff + profileMatch + rng() * 0.35

        const firstSub = sem.subGenres[0]
        const subLabel = firstSub ? SUB_GENRE_LABELS_ZH[firstSub] : undefined
        const reason =
            sem.energy >= 4 && subLabel
                ? `能量充电 · ${subLabel}`
                : sem.scenes.includes('driving')
                    ? '公路律动 · 节奏提神'
                    : '高能节拍 · 提神充电'

        mainCandidates.push({ music, score, reason })
        if (fit >= 0.5) {
            seedSemantics.push({
                sem,
                weight: (1 + Math.max(0, behaviorScore)) * fit * Math.max(0.3, sem.confidence),
            })
        }
    }

    if (mainCandidates.length === 0) {
        return generateDailyRecommendations({ ...ctx, limit }).map((c) => ({
            ...c,
            reason: '曲库高能标签不足，先为你精选热门节奏',
        }))
    }

    mainCandidates.sort((a, b) => b.score - a.score)
    const directTarget = Math.round(limit * 0.7)
    const picked = new Set<string>()
    const merged: ScoredCandidate[] = []

    for (const c of mainCandidates) {
        if (merged.length >= directTarget) break
        picked.add(c.music.id)
        merged.push(c)
    }

    const topSeeds = seedSemantics.sort((a, b) => b.weight - a.weight).slice(0, 8)
    const expandPool: ScoredCandidate[] = []
    if (topSeeds.length > 0) {
        for (const music of ctx.allMusics) {
            if (picked.has(music.id)) continue
            const s = prefs.statsMap.get(music.id)
            if (s && s.quickSkipCount >= 2) continue
            const sem = ctx.semanticsMap.get(music.id)
            if (!sem) continue

            const fit = getSceneSemanticFit(sem, 'energy_boost')
            if (fit < 0) continue

            let bestSim = 0
            for (const seed of topSeeds) {
                const sim = computeTrackSemanticSimilarity(sem, seed.sem)
                if (sim > bestSim) bestSim = sim
            }
            if (bestSim < 0.45) continue

            const profileBonus = semanticProfile
                ? computeProfileMatchScore(sem, semanticProfile).score * 0.35
                : 0
            const unheardBonus = !s || s.totalPlayCount === 0 ? 0.35 : 0
            const score =
                bestSim * 2.8 * Math.max(0.3, sem.confidence) +
                fit * 1.4 +
                profileBonus +
                unheardBonus +
                rng() * 0.4
            const firstSub = sem.subGenres[0]
            const subLabel = firstSub ? SUB_GENRE_LABELS_ZH[firstSub] : undefined
            expandPool.push({
                music,
                score,
                reason: subLabel ? `能量延伸 · ${subLabel}` : '相似高能律动',
            })
        }
    }

    expandPool.sort((a, b) => b.score - a.score)
    for (const c of expandPool) {
        if (merged.length >= limit) break
        picked.add(c.music.id)
        merged.push(c)
    }
    for (const c of mainCandidates) {
        if (merged.length >= limit) break
        if (picked.has(c.music.id)) continue
        picked.add(c.music.id)
        merged.push(c)
    }

    return diversifyCandidates(merged, limit, 3, 2)
}

export function generateUnheardExploreRecommendations(ctx: RecommendationContext): ScoredCandidate[] {
    const limit = ctx.limit ?? 20
    if (ctx.allMusics.length === 0) return []

    const prefs = buildPreferenceMaps(ctx.allMusics, ctx.trackStats)
    const semanticProfile = buildUserSemanticProfile(ctx.trackStats, ctx.semanticsMap)
    const rng = createSeededRng(ctx.seed)
    const candidates: ScoredCandidate[] = []

    for (const music of ctx.allMusics) {
        const s = prefs.statsMap.get(music.id)
        if (s && s.totalPlayCount > 0) continue
        if (s && s.quickSkipCount >= 2) continue

        const aAff = prefs.artistAffinity.get(normKey(music.artist)) ?? 0
        const albAff = prefs.albumAffinity.get(normKey(music.albumId || music.album)) ?? 0
        const gAff = prefs.genreAffinity.get(normKey(music.genre)) ?? 0
        const sem = ctx.semanticsMap?.get(music.id)
        const semMatch =
            sem && semanticProfile.totalWeight > 0
                ? computeProfileMatchScore(sem, semanticProfile)
                : { score: 0 }
        const y = parseYear(music.year)
        const yMatch =
            prefs.preferredYear !== null && y !== null && Math.abs(y - prefs.preferredYear) <= 3

        let score = rng() * 0.8 + Math.min(3.4, semMatch.score)
        let reason = '曲库未听探索'
        if (semMatch.reason && semMatch.score >= 1.2 && aAff === 0) {
            reason = semMatch.reason
        } else if (aAff > 0) {
            score += 3.0 + Math.min(2, aAff * 0.2)
            reason = `常听歌手 · ${music.artist}`
        } else if (albAff > 0) {
            score += 2.5 + Math.min(1.5, albAff * 0.2)
            reason = '常听专辑未听曲目'
        } else if (semMatch.reason) {
            reason = semMatch.reason
        } else if (gAff > 0) {
            score += 1.5
            reason = `偏好流派 · ${music.genre}`
        } else if (yMatch) {
            score += 1.0
            reason = `偏好年代 · ${y}`
        }

        candidates.push({ music, score, reason })
    }

    candidates.sort((a, b) => b.score - a.score)
    return diversifyCandidates(candidates, limit, 3, 2)
}

function getEffectivePrimaryGenre(
    music: Music,
    semanticsMap?: Map<string, TrackSemanticsRecord>
): PrimaryGenre | null {
    const sem = semanticsMap?.get(music.id)
    if (sem) return sem.primaryGenre
    return resolvePrimaryGenreFromRaw(music.genre)
}

export function getAvailableGenres(
    allMusics: Music[],
    trackStats: UserTrackStats[],
    semanticsMap?: Map<string, TrackSemanticsRecord>
): AvailableGenreItem[] {
    const counts = new Map<PrimaryGenre, number>()
    const musicGenreMap = new Map<string, PrimaryGenre>()

    for (const music of allMusics) {
        const g = getEffectivePrimaryGenre(music, semanticsMap)
        if (!g) continue
        musicGenreMap.set(music.id, g)
        counts.set(g, (counts.get(g) ?? 0) + 1)
    }

    const affinity = new Map<PrimaryGenre, number>()
    for (const s of trackStats) {
        const g = musicGenreMap.get(s.musicId)
        if (!g) continue
        const w = Math.max(
            0,
            s.totalPlayCount * (0.5 + s.avgCompletionRate * 0.5) - s.quickSkipCount * 0.4
        )
        if (w > 0) affinity.set(g, (affinity.get(g) ?? 0) + w)
    }

    const list: AvailableGenreItem[] = []
    for (const [genre, trackCount] of counts.entries()) {
        list.push({
            genre,
            label: PRIMARY_GENRE_LABELS_ZH[genre] ?? genre,
            trackCount,
            affinityScore: Math.round((affinity.get(genre) ?? 0) * 100) / 100,
        })
    }

    list.sort((a, b) => {
        if (b.affinityScore !== a.affinityScore) return b.affinityScore - a.affinityScore
        return b.trackCount - a.trackCount
    })
    return list
}

export function generateGenreMixRecommendations(
    ctx: RecommendationContext,
    targetGenre: PrimaryGenre
): ScoredCandidate[] {
    const limit = ctx.limit ?? 20
    if (ctx.allMusics.length === 0) return []

    const matchingTracks = ctx.allMusics.filter(
        (m) => getEffectivePrimaryGenre(m, ctx.semanticsMap) === targetGenre
    )
    if (matchingTracks.length === 0) return []

    const prefs = buildPreferenceMaps(ctx.allMusics, ctx.trackStats)
    const semanticProfile = buildUserSemanticProfile(ctx.trackStats, ctx.semanticsMap)
    const rng = createSeededRng(ctx.seed)
    const genreLabel = PRIMARY_GENRE_LABELS_ZH[targetGenre] ?? targetGenre

    const candidates: ScoredCandidate[] = []
    for (const music of matchingTracks) {
        const s = prefs.statsMap.get(music.id)
        if (s && s.quickSkipCount >= 2 && s.totalPlayCount <= 1) continue

        const sem = ctx.semanticsMap?.get(music.id)
        const conf = sem ? Math.max(0.35, sem.confidence) : 0.45
        const semMatch =
            sem && semanticProfile.totalWeight > 0
                ? computeProfileMatchScore(sem, semanticProfile)
                : { score: 0 }
        const aAff = prefs.artistAffinity.get(normKey(music.artist)) ?? 0

        let behaviorScore = 0
        let reason = `${genreLabel}精选`
        if (s && s.totalPlayCount > 0) {
            behaviorScore =
                Math.min(3.5, s.totalPlayCount * 0.45) +
                s.avgCompletionRate * 1.4 -
                s.quickSkipCount * 0.8
            reason = s.avgCompletionRate >= 0.85 ? `${genreLabel} · 高完播` : `${genreLabel}常听`
        } else if (sem?.subGenres[0]) {
            const subLabel = SUB_GENRE_LABELS_ZH[sem.subGenres[0]]
            reason = subLabel ? `${genreLabel} · ${subLabel}` : `${genreLabel}未听精选`
        } else if (aAff > 0) {
            reason = `${genreLabel} · 常听歌手`
        }

        const total =
            behaviorScore +
            Math.min(2.6, semMatch.score * 0.85) +
            Math.min(1.5, aAff * 0.25) +
            conf * 0.6 +
            rng() * 0.7

        candidates.push({ music, score: total, reason })
    }

    candidates.sort((a, b) => b.score - a.score)
    return diversifyCandidates(candidates, limit, 3, 2)
}

export interface RadioNextOptions {
    seedMusicIds: string[]
    recentPlayedIds?: string[]
    recentSkippedIds?: string[]
    excludeIds?: string[]
    limit?: number
    explorationRate?: number
}

export function generateRadioNextRecommendations(
    ctx: RecommendationContext,
    options: RadioNextOptions
): ScoredCandidate[] {
    const limit = Math.max(1, Math.min(20, Math.floor(options.limit ?? ctx.limit ?? 5)))
    if (ctx.allMusics.length === 0) return []

    const explorationRate = Math.max(0, Math.min(0.5, options.explorationRate ?? 0.2))
    const prefs = buildPreferenceMaps(ctx.allMusics, ctx.trackStats)
    const semanticProfile = buildUserSemanticProfile(ctx.trackStats, ctx.semanticsMap)
    const rng = createSeededRng(ctx.seed)

    const hardExclude = new Set<string>([
        ...(options.excludeIds ?? []),
        ...options.seedMusicIds,
        ...(options.recentSkippedIds ?? []),
    ])

    const twoHoursAgo = ctx.now - 2 * 60 * 60 * 1000
    const cooldownExclude = new Set<string>()
    for (const evt of ctx.recentEvents) {
        if (evt.endedAt >= twoHoursAgo || evt.startedAt >= twoHoursAgo) {
            cooldownExclude.add(evt.musicId)
        }
    }
    for (const id of options.recentPlayedIds ?? []) {
        cooldownExclude.add(id)
    }

    const seedSemantics: TrackSemanticsRecord[] = []
    const recentSemantics: TrackSemanticsRecord[] = []
    const skippedSemantics: TrackSemanticsRecord[] = []
    const anchorArtists = new Set<string>()
    const anchorGenres = new Set<PrimaryGenre>()

    for (const id of options.seedMusicIds) {
        const m = prefs.musicMap.get(id)
        if (m) {
            const aKey = normKey(m.artist)
            if (aKey) anchorArtists.add(aKey)
            const g = getEffectivePrimaryGenre(m, ctx.semanticsMap)
            if (g) anchorGenres.add(g)
        }
        const sem = ctx.semanticsMap?.get(id)
        if (sem) seedSemantics.push(sem)
    }

    const recentTail = (options.recentPlayedIds ?? []).slice(-5)
    for (const id of recentTail) {
        const m = prefs.musicMap.get(id)
        if (m) {
            const aKey = normKey(m.artist)
            if (aKey) anchorArtists.add(aKey)
            const g = getEffectivePrimaryGenre(m, ctx.semanticsMap)
            if (g) anchorGenres.add(g)
        }
        const sem = ctx.semanticsMap?.get(id)
        if (sem) recentSemantics.push(sem)
    }

    for (const id of (options.recentSkippedIds ?? []).slice(-10)) {
        const sem = ctx.semanticsMap?.get(id)
        if (sem) skippedSemantics.push(sem)
    }

    const allAnchorSemantics = [...seedSemantics, ...recentSemantics]
    const anchorEnergy =
        allAnchorSemantics.length > 0
            ? allAnchorSemantics.reduce((acc, s) => acc + s.energy, 0) / allAnchorSemantics.length
            : 3

    const scorePool = (applyCooldown: boolean): { main: ScoredCandidate[]; explore: ScoredCandidate[] } => {
        const main: ScoredCandidate[] = []
        const explore: ScoredCandidate[] = []

        for (const music of ctx.allMusics) {
            if (hardExclude.has(music.id)) continue
            if (applyCooldown && cooldownExclude.has(music.id)) continue

            const s = prefs.statsMap.get(music.id)
            if (applyCooldown && s && s.quickSkipCount >= 3 && s.totalPlayCount <= 1) continue

            const sem = ctx.semanticsMap?.get(music.id)
            const aKey = normKey(music.artist)
            const effGenre = getEffectivePrimaryGenre(music, ctx.semanticsMap)

            let skipPenalty = 0
            if (sem && skippedSemantics.length > 0) {
                let maxSkipSim = 0
                for (const sk of skippedSemantics) {
                    const sim = computeTrackSemanticSimilarity(sem, sk)
                    if (sim > maxSkipSim) maxSkipSim = sim
                }
                if (maxSkipSim > 0.6) {
                    skipPenalty = (maxSkipSim - 0.5) * 2.2
                }
            }

            if (sem && allAnchorSemantics.length > 0) {
                let seedSim = 0
                if (seedSemantics.length > 0) {
                    seedSim =
                        seedSemantics.reduce((acc, a) => acc + computeTrackSemanticSimilarity(sem, a), 0) /
                        seedSemantics.length
                }
                let recentSim = 0
                if (recentSemantics.length > 0) {
                    recentSim =
                        recentSemantics.reduce((acc, a) => acc + computeTrackSemanticSimilarity(sem, a), 0) /
                        recentSemantics.length
                }
                const anchorSim =
                    seedSemantics.length > 0 && recentSemantics.length > 0
                        ? seedSim * 0.6 + recentSim * 0.4
                        : seedSemantics.length > 0
                          ? seedSim
                          : recentSim

                const profileBonus =
                    semanticProfile.totalWeight > 0
                        ? Math.min(0.8, computeProfileMatchScore(sem, semanticProfile).score * 0.25)
                        : 0
                const behaviorAdj = s
                    ? Math.min(0.7, s.avgCompletionRate * 0.55) - Math.min(1.5, s.quickSkipCount * 0.5)
                    : 0.15

                const score =
                    anchorSim * 4.0 * Math.max(0.4, sem.confidence) +
                    profileBonus +
                    behaviorAdj -
                    skipPenalty +
                    rng() * 0.35

                const primaryLabel = PRIMARY_GENRE_LABELS_ZH[sem.primaryGenre] ?? sem.primaryGenre
                const subLabel = sem.subGenres[0] ? SUB_GENRE_LABELS_ZH[sem.subGenres[0]] : undefined
                const reason =
                    anchorSim >= 0.72
                        ? `相似风格 · ${subLabel ?? primaryLabel}`
                        : anchorSim >= 0.55
                          ? `氛围相近 · ${primaryLabel}`
                          : '无限电台顺播'

                main.push({ music, score, reason })

                if (
                    anchorSim >= 0.32 &&
                    anchorSim < 0.65 &&
                    Math.abs(sem.energy - anchorEnergy) <= 1 &&
                    skipPenalty === 0
                ) {
                    const longTailBoost = !s || s.totalPlayCount === 0 ? 0.65 : s.totalPlayCount === 1 ? 0.3 : 0
                    explore.push({
                        music,
                        score: score + 0.3 + longTailBoost + rng() * 0.4,
                        reason:
                            !s || s.totalPlayCount === 0
                                ? `冷门探索 · ${subLabel ?? primaryLabel}`
                                : `延展探索 · ${subLabel ?? primaryLabel}`,
                    })
                }
                continue
            }

            // Fallback when semantics are unavailable on anchor or candidate
            let fallbackScore = rng() * 0.6
            let reason = '无限电台顺播'
            if (effGenre && anchorGenres.has(effGenre)) {
                fallbackScore += 1.8
                reason = `同流派 · ${PRIMARY_GENRE_LABELS_ZH[effGenre] ?? effGenre}`
            }
            if (aKey && anchorArtists.has(aKey)) {
                fallbackScore += 1.0
                reason = `同歌手延展 · ${music.artist}`
            }
            if (s) {
                fallbackScore += Math.min(0.8, s.avgCompletionRate * 0.6) - Math.min(1.5, s.quickSkipCount * 0.5)
            }
            fallbackScore -= skipPenalty
            main.push({ music, score: fallbackScore, reason })

            // 无语义/低置信度冷门未听曲也允许进入探索槽位，避免永远被排除出无限电台
            if ((!sem || sem.confidence < 0.5) && (!s || (s.totalPlayCount <= 1 && s.quickSkipCount === 0))) {
                explore.push({
                    music,
                    score: 1.2 + rng() * 0.9,
                    reason: '冷门盲盒 · 曲库遗珠',
                })
            }
        }

        main.sort((a, b) => b.score - a.score)
        explore.sort((a, b) => b.score - a.score)
        return { main, explore }
    }

    let { main, explore } = scorePool(true)
    if (main.length < limit) {
        const relaxed = scorePool(false)
        main = relaxed.main
        explore = relaxed.explore
    }

    const exploreTarget = limit >= 3 ? Math.round(limit * explorationRate) : 0
    const mainTarget = Math.max(1, limit - exploreTarget)

    const mainPicked = diversifyCandidates(main, mainTarget, 2, 1)
    const pickedIds = new Set(mainPicked.map((c) => c.music.id))

    const exploreCandidates = explore.filter((c) => !pickedIds.has(c.music.id))
    const explorePicked = diversifyCandidates(exploreCandidates, exploreTarget, 1, 1)
    for (const c of explorePicked) pickedIds.add(c.music.id)

    const combined = [...mainPicked, ...explorePicked]
    if (combined.length < limit) {
        const remainder = main.filter((c) => !pickedIds.has(c.music.id))
        const extra = diversifyCandidates(remainder, limit - combined.length, 2, 1)
        combined.push(...extra)
    }

    return combined.slice(0, limit)
}

export function generateHiddenGemsRecommendations(ctx: RecommendationContext): ScoredCandidate[] {
    const limit = ctx.limit ?? 20
    if (ctx.allMusics.length === 0) return []

    const prefs = buildPreferenceMaps(ctx.allMusics, ctx.trackStats)
    const rng = createSeededRng(ctx.seed)

    // Count library frequency per artist and per primary genre to detect true long-tail tracks
    const artistTrackCounts = new Map<string, number>()
    const genreTrackCounts = new Map<PrimaryGenre, number>()
    for (const m of ctx.allMusics) {
        const aKey = normKey(m.artist)
        if (aKey) artistTrackCounts.set(aKey, (artistTrackCounts.get(aKey) ?? 0) + 1)
        const g = getEffectivePrimaryGenre(m, ctx.semanticsMap)
        if (g) genreTrackCounts.set(g, (genreTrackCounts.get(g) ?? 0) + 1)
    }

    const collect = (maxPlayCount: number): ScoredCandidate[] => {
        const list: ScoredCandidate[] = []
        for (const music of ctx.allMusics) {
            const s = prefs.statsMap.get(music.id)
            if (s && s.quickSkipCount >= 2) continue
            const plays = s?.totalPlayCount ?? 0
            if (plays > maxPlayCount) continue

            const aKey = normKey(music.artist)
            const aAff = prefs.artistAffinity.get(aKey) ?? 0
            const artistCount = artistTrackCounts.get(aKey) ?? 1
            const sem = ctx.semanticsMap?.get(music.id)
            const effGenre = getEffectivePrimaryGenre(music, ctx.semanticsMap)

            // Coldness / long-tail score
            let score = plays === 0 ? 2.4 : plays === 1 ? 1.4 : Math.max(0, 0.8 - plays * 0.2)
            let reason = '盲盒漫游 · 曲库遗珠'

            // Niche / long-tail artist boost (rare in library or never played)
            if (artistCount <= 3) {
                score += 0.9
            }
            if (aAff === 0) {
                score += 0.7
            }

            if (!sem || sem.confidence < 0.5) {
                // Guarantee untagged / low-confidence tracks a fair chance in blind-box roam
                score += 1.2
                reason = plays === 0 ? '盲盒漫游 · 未听冷门' : '盲盒漫游 · 曲库遗珠'
            } else {
                const primaryLabel = PRIMARY_GENRE_LABELS_ZH[sem.primaryGenre] ?? sem.primaryGenre
                const subLabel = sem.subGenres[0] ? SUB_GENRE_LABELS_ZH[sem.subGenres[0]] : undefined
                const gCount = effGenre ? (genreTrackCounts.get(effGenre) ?? 0) : 0
                if (gCount > 0 && gCount <= Math.max(5, ctx.allMusics.length * 0.08)) {
                    score += 0.8
                    reason = `小众遗珠 · ${subLabel ?? primaryLabel}`
                } else {
                    reason = `冷门遗珠 · ${subLabel ?? primaryLabel}`
                }
            }

            score += rng() * 1.8
            list.push({ music, score, reason })
        }
        list.sort((a, b) => b.score - a.score)
        return list
    }

    let pool = collect(1)
    if (pool.length < Math.min(limit, ctx.allMusics.length)) {
        pool = collect(Number.POSITIVE_INFINITY)
    }

    // Strict diversity: max 1 per artist, max 1 per album for true blind-box discovery
    return diversifyCandidates(pool, limit, 1, 1)
}
