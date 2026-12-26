import { SUB_GENRE_LABELS_ZH, type TrackSemanticsRecord } from '../../types/semantics'
import {
    buildUserSemanticProfile,
    computeProfileMatchScore,
    computeTrackSemanticSimilarity,
    getSceneSemanticFit,
    getTimeSlotSemanticFit,
} from '../semantics'
import { generateDailyRecommendations } from './daily'
import {
    buildPreferenceMaps,
    createSeededRng,
    diversifyCandidates,
    getTimeSlotMeta,
    normKey,
    parseYear,
} from './shared'
import type { RecommendationContext, ScoredCandidate } from './types'

const formatTimeSlotColdStartReason = (
    fit: number,
    totalSlotPlays: number,
    slotTitle: string,
    fallbackReason: string
): string => {
    if (fit >= 0.8) return `${slotTitle}氛围契合`
    if (totalSlotPlays === 0) return `正在学习你的${slotTitle}偏好`
    return fallbackReason
}

const formatEnergyBoostReason = (sem: TrackSemanticsRecord, subLabel?: string): string => {
    if (sem.energy >= 4 && subLabel) return `能量充电 · ${subLabel}`
    if (sem.scenes.includes('driving')) return '公路律动 · 节奏提神'
    return '高能节拍 · 提神充电'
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
        const fallback = generateDailyRecommendations({ ...ctx, limit })
        if (ctx.semanticsMap && ctx.semanticsMap.size > 0) {
            const rescored = fallback
                .map((c) => {
                    const sem = ctx.semanticsMap?.get(c.music.id)
                    const fit = sem ? getTimeSlotSemanticFit(sem, slotMeta.slot) : 0
                    return {
                        ...c,
                        score: c.score + fit * 1.5,
                        reason: formatTimeSlotColdStartReason(
                            fit,
                            totalSlotPlays,
                            slotMeta.title,
                            c.reason
                        ),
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
        const reason = formatEnergyBoostReason(sem, subLabel)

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
