import {
    PRIMARY_GENRE_LABELS_ZH,
    SUB_GENRE_LABELS_ZH,
    type PrimaryGenre,
} from '../../types/semantics'
import { buildUserSemanticProfile, computeProfileMatchScore } from '../semantics'
import {
    buildPreferenceMaps,
    coldStartSample,
    createSeededRng,
    diversifyCandidates,
    getEffectivePrimaryGenre,
    normKey,
    parseYear,
} from './shared'
import type { RecommendationContext, ScoredCandidate, TopPlayedRange } from './types'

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
