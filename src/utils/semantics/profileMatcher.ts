import type { UserTrackStats } from '../../types/analytics'
import {
    PRIMARY_GENRE_LABELS_ZH,
    SEMANTIC_MOOD_LABELS_ZH,
    SUB_GENRE_LABELS_ZH,
    type PrimaryGenre,
    type SemanticLanguage,
    type SemanticMood,
    type SemanticScene,
    type SubGenre,
    type TrackSemanticsCore,
    type TrackSemanticsRecord,
} from '../../types/semantics'

function jaccardSimilarity(a: readonly string[], b: readonly string[]): number {
    if (a.length === 0 && b.length === 0) return 0
    const setA = new Set(a)
    let inter = 0
    for (const item of b) {
        if (setA.has(item)) inter += 1
    }
    const union = setA.size + new Set(b).size - inter
    return union > 0 ? inter / union : 0
}

/**
 * Calibrated track-to-track semantic similarity in [0, 1].
 * Includes an energy-gap penalty (-0.15 when |Δenergy| >= 3) to prevent
 * high-energy dance/rock tracks from matching slow ballads solely on shared pop/language tags.
 */
export function computeTrackSemanticSimilarity(
    a: TrackSemanticsCore,
    b: TrackSemanticsCore
): number {
    const genreMatch = a.primaryGenre === b.primaryGenre ? 1 : 0
    const subMatch = jaccardSimilarity(a.subGenres, b.subGenres)
    const energyDiff = Math.abs(a.energy - b.energy)
    const dist3D = (energyDiff + Math.abs(a.valence - b.valence) + Math.abs(a.tempo - b.tempo)) / 3
    const vecMatch = 1 - dist3D / 4
    const moodMatch = jaccardSimilarity(a.moods, b.moods)
    const langVocalMatch =
        (a.language === b.language ? 0.6 : 0) + (a.vocalType === b.vocalType ? 0.4 : 0)

    let raw =
        0.25 * genreMatch +
        0.25 * subMatch +
        0.25 * vecMatch +
        0.15 * moodMatch +
        0.1 * langVocalMatch

    if (energyDiff >= 3) {
        raw -= 0.15
    }
    return Math.max(0, Math.min(1, raw))
}

export interface UserSemanticProfile {
    primaryGenreWeights: Map<PrimaryGenre, number>
    subGenreWeights: Map<SubGenre, number>
    moodWeights: Map<SemanticMood, number>
    sceneWeights: Map<SemanticScene, number>
    languageWeights: Map<SemanticLanguage, number>
    avgEnergy: number
    avgValence: number
    avgTempo: number
    totalWeight: number
}

export function buildUserSemanticProfile(
    trackStats: UserTrackStats[],
    semanticsMap?: Map<string, TrackSemanticsRecord>
): UserSemanticProfile {
    const primaryGenreWeights = new Map<PrimaryGenre, number>()
    const subGenreWeights = new Map<SubGenre, number>()
    const moodWeights = new Map<SemanticMood, number>()
    const sceneWeights = new Map<SemanticScene, number>()
    const languageWeights = new Map<SemanticLanguage, number>()

    let totalWeight = 0
    let sumEnergy = 0
    let sumValence = 0
    let sumTempo = 0

    if (!semanticsMap || semanticsMap.size === 0) {
        return {
            primaryGenreWeights,
            subGenreWeights,
            moodWeights,
            sceneWeights,
            languageWeights,
            avgEnergy: 3,
            avgValence: 3,
            avgTempo: 3,
            totalWeight: 0,
        }
    }

    for (const s of trackStats) {
        const sem = semanticsMap.get(s.musicId)
        if (!sem) continue
        const rawWeight = Math.max(
            0,
            s.totalPlayCount * (0.5 + s.avgCompletionRate * 0.5) - s.quickSkipCount * 0.4
        )
        const weight = rawWeight * Math.max(0.25, sem.confidence)
        if (weight <= 0) continue

        totalWeight += weight
        sumEnergy += sem.energy * weight
        sumValence += sem.valence * weight
        sumTempo += sem.tempo * weight

        primaryGenreWeights.set(
            sem.primaryGenre,
            (primaryGenreWeights.get(sem.primaryGenre) ?? 0) + weight
        )
        for (const sub of sem.subGenres) {
            subGenreWeights.set(sub, (subGenreWeights.get(sub) ?? 0) + weight)
        }
        for (const mood of sem.moods) {
            moodWeights.set(mood, (moodWeights.get(mood) ?? 0) + weight)
        }
        for (const scene of sem.scenes) {
            sceneWeights.set(scene, (sceneWeights.get(scene) ?? 0) + weight)
        }
        languageWeights.set(sem.language, (languageWeights.get(sem.language) ?? 0) + weight)
    }

    return {
        primaryGenreWeights,
        subGenreWeights,
        moodWeights,
        sceneWeights,
        languageWeights,
        avgEnergy: totalWeight > 0 ? sumEnergy / totalWeight : 3,
        avgValence: totalWeight > 0 ? sumValence / totalWeight : 3,
        avgTempo: totalWeight > 0 ? sumTempo / totalWeight : 3,
        totalWeight,
    }
}

export function computeProfileMatchScore(
    sem: TrackSemanticsCore,
    profile: UserSemanticProfile
): { score: number; reason?: string } {
    if (profile.totalWeight <= 0) return { score: 0 }

    const pNorm = (profile.primaryGenreWeights.get(sem.primaryGenre) ?? 0) / profile.totalWeight

    let bestSub: SubGenre | null = null
    let bestSubNorm = 0
    let subSum = 0
    for (const sub of sem.subGenres) {
        const w = (profile.subGenreWeights.get(sub) ?? 0) / profile.totalWeight
        subSum += w
        if (w > bestSubNorm) {
            bestSubNorm = w
            bestSub = sub
        }
    }
    const subNorm = sem.subGenres.length > 0 ? Math.min(1, subSum / sem.subGenres.length) : 0

    let bestMood: SemanticMood | null = null
    let bestMoodNorm = 0
    let moodSum = 0
    for (const mood of sem.moods) {
        const w = (profile.moodWeights.get(mood) ?? 0) / profile.totalWeight
        moodSum += w
        if (w > bestMoodNorm) {
            bestMoodNorm = w
            bestMood = mood
        }
    }
    const moodNorm = sem.moods.length > 0 ? Math.min(1, moodSum / sem.moods.length) : 0

    const langNorm = (profile.languageWeights.get(sem.language) ?? 0) / profile.totalWeight
    const dist3D =
        (Math.abs(sem.energy - profile.avgEnergy) +
            Math.abs(sem.valence - profile.avgValence) +
            Math.abs(sem.tempo - profile.avgTempo)) /
        3
    const vecMatch = Math.max(0, 1 - dist3D / 4)

    // Scale into ~0..3.5 range to blend cleanly with existing artist/album affinity scores
    const rawScore =
        (pNorm * 1.1 + subNorm * 1.4 + moodNorm * 0.65 + vecMatch * 0.45 + langNorm * 0.25) *
        Math.max(0.3, sem.confidence)

    let reason: string | undefined
    if (bestSub && bestSubNorm >= 0.12) {
        reason = `偏好曲风 · ${SUB_GENRE_LABELS_ZH[bestSub] ?? bestSub}`
    } else if (bestMood && bestMoodNorm >= 0.15) {
        reason = `偏好氛围 · ${SEMANTIC_MOOD_LABELS_ZH[bestMood] ?? bestMood}`
    } else if (pNorm >= 0.15) {
        reason = `偏好流派 · ${PRIMARY_GENRE_LABELS_ZH[sem.primaryGenre] ?? sem.primaryGenre}`
    }

    return { score: rawScore, reason }
}

/**
 * Returns a semantic suitability multiplier/bonus in [-1.0, +1.5] for a given time slot.
 * Prevents high-energy dance/rock tracks from leaking into late-night playlists and vice versa.
 */
export function getTimeSlotSemanticFit(
    sem: TrackSemanticsCore,
    slot: 'morning' | 'afternoon' | 'evening' | 'late_night'
): number {
    let fit = 0
    const sceneSet = new Set(sem.scenes)
    const moodSet = new Set(sem.moods)

    switch (slot) {
        case 'morning':
            if (sceneSet.has('morning') || sceneSet.has('commute')) fit += 0.8
            if (moodSet.has('uplifting') || moodSet.has('playful') || moodSet.has('energetic')) fit += 0.4
            if (sem.energy >= 3 && sem.valence >= 3) fit += 0.3
            if (sem.energy === 1 && sem.valence === 1) fit -= 0.5
            break
        case 'afternoon':
            if (sceneSet.has('focus') || sceneSet.has('commute')) fit += 0.8
            if (sem.energy >= 2 && sem.energy <= 4) fit += 0.3
            if (sem.energy === 5) fit -= 0.4
            break
        case 'evening':
            if (sceneSet.has('relax') || sceneSet.has('driving')) fit += 0.8
            if (moodSet.has('chill') || moodSet.has('healing') || moodSet.has('groovy')) fit += 0.4
            if (sem.energy >= 2 && sem.energy <= 3) fit += 0.3
            break
        case 'late_night':
            if (sceneSet.has('late_night') || sceneSet.has('sleep') || sceneSet.has('rainy_day')) fit += 0.9
            if (moodSet.has('chill') || moodSet.has('lonely') || moodSet.has('dreamy') || moodSet.has('melancholy')) fit += 0.4
            if (sem.energy <= 2) fit += 0.4
            if (sem.energy >= 4) fit -= 1.0
            break
    }

    return fit * Math.max(0.3, sem.confidence)
}

export type SemanticFitProfile = 'morning' | 'afternoon' | 'evening' | 'late_night' | 'energy_boost'

/**
 * Unified semantic suitability score across time slots and explicit complementary scenes.
 */
export function getSceneSemanticFit(
    sem: TrackSemanticsCore,
    profile: SemanticFitProfile
): number {
    if (profile !== 'energy_boost') {
        return getTimeSlotSemanticFit(sem, profile)
    }

    let fit = 0
    const sceneSet = new Set(sem.scenes)
    const moodSet = new Set(sem.moods)

    if (
        sceneSet.has('workout') ||
        sceneSet.has('driving') ||
        sceneSet.has('party') ||
        sceneSet.has('commute')
    ) {
        fit += 0.8
    }
    if (
        moodSet.has('energetic') ||
        moodSet.has('uplifting') ||
        moodSet.has('groovy') ||
        moodSet.has('intense')
    ) {
        fit += 0.4
    }
    if (sem.energy >= 4) {
        fit += 0.4
    }
    if (sem.tempo >= 3) {
        fit += 0.2
    }
    if (sceneSet.has('sleep') || sem.energy <= 1) {
        fit -= 1.2
    } else if (sem.energy <= 2) {
        fit -= 0.9
    }

    return fit * Math.max(0.3, sem.confidence)
}
