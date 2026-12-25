import type { Music } from '../../types/Music'
import type { RecommendationScene, UserTrackStats } from '../../types/analytics'
import type { PrimaryGenre, TrackSemanticsRecord } from '../../types/semantics'
import { resolvePrimaryGenreFromRaw } from '../semantics'
import type { ScoredCandidate, TimeSlotMeta } from './types'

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

export function normKey(v?: string): string {
    return (v || '').trim().toLowerCase()
}

export function parseYear(v?: string): number | null {
    if (!v) return null
    const m = /(\d{4})/.exec(v)
    if (!m) return null
    const n = Number(m[1])
    return n >= 1900 && n <= 2100 ? n : null
}

export function getEffectivePrimaryGenre(
    music: Music,
    semanticsMap?: Map<string, TrackSemanticsRecord>
): PrimaryGenre | null {
    const sem = semanticsMap?.get(music.id)
    if (sem) return sem.primaryGenre
    return resolvePrimaryGenreFromRaw(music.genre)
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

export function buildPreferenceMaps(allMusics: Music[], trackStats: UserTrackStats[]) {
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

export function coldStartSample(
    allMusics: Music[],
    limit: number,
    seed: number,
    reason: string
): ScoredCandidate[] {
    const rng = createSeededRng(seed)
    const candidates: ScoredCandidate[] = allMusics.map((music) => ({
        music,
        score: rng(),
        reason,
    }))
    candidates.sort((a, b) => b.score - a.score)
    return diversifyCandidates(candidates, limit, 2, 1)
}
