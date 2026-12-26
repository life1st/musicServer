import type { Music } from '../../types/Music'
import type { UserTrackStats } from '../../types/analytics'
import {
    PRIMARY_GENRE_LABELS_ZH,
    SUB_GENRE_LABELS_ZH,
    type AvailableGenreItem,
    type PrimaryGenre,
    type TrackSemanticsRecord,
} from '../../types/semantics'
import {
    buildUserSemanticProfile,
    computeProfileMatchScore,
    computeTrackSemanticSimilarity,
} from '../semantics'
import {
    buildPreferenceMaps,
    createSeededRng,
    diversifyCandidates,
    getEffectivePrimaryGenre,
    normKey,
} from './shared'
import type { RadioNextOptions, RecommendationContext, ScoredCandidate } from './types'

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

const blendAnchorSimilarity = (
    seedSim: number,
    hasSeeds: boolean,
    recentSim: number,
    hasRecent: boolean
): number => {
    if (hasSeeds && hasRecent) return seedSim * 0.6 + recentSim * 0.4
    if (hasSeeds) return seedSim
    return recentSim
}

const formatRadioSimilarityReason = (
    anchorSim: number,
    primaryLabel: string,
    subLabel?: string
): string => {
    if (anchorSim >= 0.72) return `相似风格 · ${subLabel ?? primaryLabel}`
    if (anchorSim >= 0.55) return `氛围相近 · ${primaryLabel}`
    return '无限电台顺播'
}

const computeRadioLongTailBoost = (stats?: UserTrackStats): number => {
    if (!stats || stats.totalPlayCount === 0) return 0.65
    if (stats.totalPlayCount === 1) return 0.3
    return 0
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
                const anchorSim = blendAnchorSimilarity(
                    seedSim,
                    seedSemantics.length > 0,
                    recentSim,
                    recentSemantics.length > 0
                )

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
                const reason = formatRadioSimilarityReason(anchorSim, primaryLabel, subLabel)

                main.push({ music, score, reason })

                if (
                    anchorSim >= 0.32 &&
                    anchorSim < 0.65 &&
                    Math.abs(sem.energy - anchorEnergy) <= 1 &&
                    skipPenalty === 0
                ) {
                    const longTailBoost = computeRadioLongTailBoost(s)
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
