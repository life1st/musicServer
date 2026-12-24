import crypto from 'crypto'
import type { Music } from '../types/Music'
import type { UserTrackStats } from '../types/analytics'
import {
    MAX_MOODS,
    MAX_SCENES,
    MAX_SUB_GENRES,
    PRIMARY_GENRES,
    PRIMARY_GENRE_LABELS_ZH,
    SEMANTIC_ERAS,
    SEMANTIC_LANGUAGES,
    SEMANTIC_MOODS,
    SEMANTIC_MOOD_LABELS_ZH,
    SEMANTIC_SCENES,
    SEMANTIC_SCHEMA_VERSION,
    SUB_GENRES,
    SUB_GENRE_LABELS_ZH,
    VOCAL_TYPES,
    type PrimaryGenre,
    type SemanticEra,
    type SemanticExportBatch,
    type SemanticExportTrackInput,
    type SemanticLanguage,
    type SemanticMood,
    type SemanticScene,
    type SubGenre,
    type TrackSemanticsCore,
    type TrackSemanticsRecord,
    type VocalType,
} from '../types/semantics'

const PRIMARY_GENRE_SET = new Set<string>(PRIMARY_GENRES)
const SUB_GENRE_SET = new Set<string>(SUB_GENRES)
const MOOD_SET = new Set<string>(SEMANTIC_MOODS)
const SCENE_SET = new Set<string>(SEMANTIC_SCENES)
const LANGUAGE_SET = new Set<string>(SEMANTIC_LANGUAGES)
const VOCAL_TYPE_SET = new Set<string>(VOCAL_TYPES)
const ERA_SET = new Set<string>(SEMANTIC_ERAS)

const PRIMARY_GENRE_ALIASES: Record<string, PrimaryGenre> = {
    'r&b': 'rnb',
    'r_and_b': 'rnb',
    'hip-hop': 'hiphop',
    'hip_hop': 'hiphop',
    rap: 'hiphop',
    soundtrack: 'ost',
    anime: 'acg',
    soul: 'soul_funk',
    funk: 'soul_funk',
    mandopop: 'pop',
    cantopop: 'pop',
    jpop: 'pop',
    kpop: 'pop',
    ballad: 'pop',
    electro: 'electronic',
    edm: 'electronic',
    '流行': 'pop',
    '摇滚': 'rock',
    '民谣': 'folk',
    '乡村': 'country',
    '说唱': 'hiphop',
    '电子': 'electronic',
    '爵士': 'jazz',
    '古典': 'classical',
    '原声': 'ost',
    '纯音乐': 'ambient',
}

const SUB_GENRE_ALIASES: Record<string, SubGenre> = {
    cpop: 'mandopop',
    'c-pop': 'mandopop',
    'c_pop': 'mandopop',
    'country-pop': 'country_pop',
    'country pop': 'country_pop',
    'country-rock': 'country_rock',
    'country rock': 'country_rock',
    jpop: 'j_pop',
    'j-pop': 'j_pop',
    kpop: 'k_pop',
    'k-pop': 'k_pop',
    jrock: 'j_rock',
    'j-rock': 'j_rock',
    'city-pop': 'city_pop',
    citypop: 'city_pop',
    'lo-fi': 'lofi',
    'lo_fi': 'lofi',
    'synth-pop': 'synth_pop',
    'dream-pop': 'dream_pop',
    'indie-pop': 'indie_pop',
    'indie-rock': 'indie_rock',
    'alt-rock': 'alt_rock',
    'post-rock': 'post_rock',
    'pop-rock': 'pop_rock',
    'indie-folk': 'indie_folk',
    'neo-soul': 'neo_soul',
    'boom-bap': 'boom_bap',
    'bossa-nova': 'bossa_nova',
    'chinese-folk': 'chinese_folk',
    'china-wind': 'guofeng',
    'rnb': 'contemporary_rnb',
}

const LANGUAGE_ALIASES: Record<string, SemanticLanguage> = {
    chinese: 'zh',
    mandarin: 'zh',
    'zh-cn': 'zh',
    'zh-tw': 'zh',
    cantonese: 'yue',
    'zh-hk': 'yue',
    english: 'en',
    japanese: 'ja',
    jp: 'ja',
    korean: 'ko',
    kr: 'ko',
    none: 'instrumental',
    inst: 'instrumental',
}

function normToken(v: unknown): string {
    return String(v ?? '')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_')
}

function clampInt(v: unknown, min: number, max: number, fallback: number): number {
    const n = Number(v)
    if (!Number.isFinite(n)) return fallback
    return Math.max(min, Math.min(max, Math.round(n)))
}

function clampFloat(v: unknown, min: number, max: number, fallback: number): number {
    const n = Number(v)
    if (!Number.isFinite(n)) return fallback
    return Math.round(Math.max(min, Math.min(max, n)) * 100) / 100
}

export function deriveEraFromYear(year?: string): SemanticEra {
    if (!year) return 'unknown'
    const m = /(\d{4})/.exec(year)
    if (!m) return 'unknown'
    const y = Number(m[1])
    if (y < 1900 || y > 2100) return 'unknown'
    if (y < 1980) return 'pre_1980'
    if (y < 1990) return '1980s'
    if (y < 2000) return '1990s'
    if (y < 2010) return '2000s'
    if (y < 2020) return '2010s'
    return '2020s'
}

export function computeTrackMetaHash(
    music: Pick<Music, 'title' | 'artist' | 'album' | 'year' | 'genre'>
): string {
    const canonical = [
        (music.title || '').trim().toLowerCase(),
        (music.artist || '').trim().toLowerCase(),
        (music.album || '').trim().toLowerCase(),
        (music.year || '').trim(),
        (music.genre || '').trim().toLowerCase(),
    ].join('|')
    return crypto.createHash('sha1').update(canonical).digest('hex').slice(0, 16)
}

export function extractLyricSnippet(rawLrc: string, maxLines = 4, maxChars = 160): string {
    if (!rawLrc || typeof rawLrc !== 'string') return ''
    const lines = rawLrc.split(/\r?\n/)
    const cleaned: string[] = []
    for (const line of lines) {
        // Strip LRC timestamps [00:12.34] and skip metadata headers [ti:...], [ar:...]
        const trimmed = line.trim()
        if (!trimmed) continue
        if (/^\[(ti|ar|al|by|offset|re|ve):/i.test(trimmed)) continue
        const text = trimmed.replace(/\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim()
        if (!text) continue
        // Skip common credit lines like "作词：xxx" / "作曲：xxx"
        if (/^(作词|作曲|编曲|制作人|混音|词|曲)\s*[:：]/.test(text)) continue
        cleaned.push(text)
        if (cleaned.length >= maxLines) break
    }
    const joined = cleaned.join(' / ')
    if (joined.length <= maxChars) return joined
    return joined.slice(0, maxChars - 1).trimEnd() + '…'
}

export interface ValidationResult {
    ok: boolean
    value?: TrackSemanticsCore
    warnings: string[]
    errors: string[]
}

export function validateAndNormalizeSemantics(
    raw: Record<string, unknown>,
    fallbackYear?: string
): ValidationResult {
    const warnings: string[] = []
    const errors: string[] = []

    if (!raw || typeof raw !== 'object') {
        return { ok: false, warnings, errors: ['Record must be a non-null object'] }
    }

    // 1. primaryGenre (required)
    const rawPrimary = normToken(raw.primaryGenre)
    let primaryGenre: PrimaryGenre | null = null
    if (PRIMARY_GENRE_SET.has(rawPrimary)) {
        primaryGenre = rawPrimary as PrimaryGenre
    } else if (PRIMARY_GENRE_ALIASES[rawPrimary]) {
        primaryGenre = PRIMARY_GENRE_ALIASES[rawPrimary]
        warnings.push(`Normalized primaryGenre "${raw.primaryGenre}" -> "${primaryGenre}"`)
    } else if (PRIMARY_GENRE_ALIASES[String(raw.primaryGenre ?? '').trim().toLowerCase()]) {
        primaryGenre = PRIMARY_GENRE_ALIASES[String(raw.primaryGenre ?? '').trim().toLowerCase()]
        warnings.push(`Normalized primaryGenre "${raw.primaryGenre}" -> "${primaryGenre}"`)
    } else {
        errors.push(`Invalid primaryGenre: "${String(raw.primaryGenre ?? '')}"`)
    }

    // 2. subGenres (0..MAX_SUB_GENRES)
    const rawSubs = Array.isArray(raw.subGenres) ? raw.subGenres : []
    const subGenres: SubGenre[] = []
    for (const item of rawSubs) {
        const tok = normToken(item)
        const resolved = SUB_GENRE_SET.has(tok)
            ? (tok as SubGenre)
            : SUB_GENRE_ALIASES[tok] || SUB_GENRE_ALIASES[String(item ?? '').trim().toLowerCase()]
        if (resolved) {
            if (!subGenres.includes(resolved) && subGenres.length < MAX_SUB_GENRES) {
                subGenres.push(resolved)
            }
        } else if (tok) {
            warnings.push(`Dropped unknown subGenre: "${String(item)}"`)
        }
    }

    // 3. moods (0..MAX_MOODS)
    const rawMoods = Array.isArray(raw.moods) ? raw.moods : []
    const moods: SemanticMood[] = []
    for (const item of rawMoods) {
        const tok = normToken(item)
        if (MOOD_SET.has(tok)) {
            if (!moods.includes(tok as SemanticMood) && moods.length < MAX_MOODS) {
                moods.push(tok as SemanticMood)
            }
        } else if (tok) {
            warnings.push(`Dropped unknown mood: "${String(item)}"`)
        }
    }

    // 4. scenes (0..MAX_SCENES)
    const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : []
    const scenes: SemanticScene[] = []
    for (const item of rawScenes) {
        const tok = normToken(item)
        if (SCENE_SET.has(tok)) {
            if (!scenes.includes(tok as SemanticScene) && scenes.length < MAX_SCENES) {
                scenes.push(tok as SemanticScene)
            }
        } else if (tok) {
            warnings.push(`Dropped unknown scene: "${String(item)}"`)
        }
    }

    // 5. Numeric scales (1..5)
    const energy = clampInt(raw.energy, 1, 5, 3)
    const valence = clampInt(raw.valence, 1, 5, 3)
    const tempo = clampInt(raw.tempo, 1, 5, 3)

    // 6. language
    const rawLang = normToken(raw.language)
    let language: SemanticLanguage = 'other'
    if (LANGUAGE_SET.has(rawLang)) {
        language = rawLang as SemanticLanguage
    } else if (LANGUAGE_ALIASES[rawLang]) {
        language = LANGUAGE_ALIASES[rawLang]
        warnings.push(`Normalized language "${raw.language}" -> "${language}"`)
    } else if (rawLang) {
        warnings.push(`Unknown language "${raw.language}", defaulted to "other"`)
    }

    // 7. vocalType
    const rawVocal = normToken(raw.vocalType)
    let vocalType: VocalType = language === 'instrumental' ? 'none' : 'male'
    if (VOCAL_TYPE_SET.has(rawVocal)) {
        vocalType = rawVocal as VocalType
    } else if (rawVocal === 'instrumental' || rawVocal === 'no_vocal') {
        vocalType = 'none'
    } else if (rawVocal) {
        warnings.push(`Unknown vocalType "${raw.vocalType}", defaulted to "${vocalType}"`)
    }

    // 8. era
    const rawEra = normToken(raw.era)
    let era: SemanticEra = deriveEraFromYear(fallbackYear)
    if (ERA_SET.has(rawEra) && rawEra !== 'unknown') {
        era = rawEra as SemanticEra
    }

    // 9. confidence
    const confidence = clampFloat(raw.confidence, 0, 1, 0.6)

    if (errors.length > 0 || !primaryGenre) {
        return { ok: false, warnings, errors }
    }

    return {
        ok: true,
        warnings,
        errors,
        value: {
            primaryGenre,
            subGenres,
            moods,
            scenes,
            energy,
            valence,
            tempo,
            language,
            vocalType,
            era,
            confidence,
        },
    }
}

export function buildAlbumGroupedBatches(
    tracks: SemanticExportTrackInput[],
    batchSize = 25
): SemanticExportBatch[] {
    const safeBatchSize = Math.max(1, Math.min(100, Math.floor(batchSize)))
    const albumGroups = new Map<string, SemanticExportTrackInput[]>()

    for (const track of tracks) {
        const key = (track.album || '').trim().toLowerCase() || '__single__'
        const list = albumGroups.get(key)
        if (list) list.push(track)
        else albumGroups.set(key, [track])
    }

    // Sort groups deterministically: larger albums first, then alphabetical
    const sortedGroups = Array.from(albumGroups.entries()).sort((a, b) => {
        if (a[0] === '__single__') return 1
        if (b[0] === '__single__') return -1
        return a[0].localeCompare(b[0])
    })

    const batches: SemanticExportBatch[] = []
    let pending: SemanticExportTrackInput[] = []
    let pendingAlbums = new Set<string>()
    let batchCounter = 0

    const flushPending = () => {
        if (pending.length === 0) return
        batchCounter += 1
        const albumLabel =
            pendingAlbums.size === 1
                ? Array.from(pendingAlbums)[0]
                : `Mixed (${pendingAlbums.size} albums)`
        batches.push({
            batchId: `batch_${String(batchCounter).padStart(4, '0')}`,
            album: albumLabel,
            year: pending.find((t) => t.year)?.year,
            tracks: pending,
        })
        pending = []
        pendingAlbums = new Set<string>()
    }

    for (const [, groupTracks] of sortedGroups) {
        // If a single album exceeds safeBatchSize, flush pending and chunk the album cleanly
        if (groupTracks.length >= safeBatchSize) {
            flushPending()
            for (let i = 0; i < groupTracks.length; i += safeBatchSize) {
                const slice = groupTracks.slice(i, i + safeBatchSize)
                batchCounter += 1
                batches.push({
                    batchId: `batch_${String(batchCounter).padStart(4, '0')}`,
                    album: slice[0]?.album || 'Unknown Album',
                    albumArtist: slice[0]?.artist,
                    year: slice.find((t) => t.year)?.year,
                    tracks: slice,
                })
            }
            continue
        }

        // Pack smaller albums together without splitting an album across batches when possible
        if (pending.length + groupTracks.length > safeBatchSize) {
            flushPending()
        }
        for (const t of groupTracks) {
            pending.push(t)
            pendingAlbums.add(t.album || 'Single')
        }
    }

    flushPending()
    return batches
}

export function buildTaggingSystemPrompt(): string {
    return [
        'You are a musicologist and per-track music metadata tagging engine for a personal music library.',
        'Given a JSON batch of tracks (grouped by album for context), output ONLY valid JSON matching the exact schema below.',
        'You MUST strictly choose enum values from the allowed vocabularies. Never invent new enum values.',
        '',
        'Per-track quality rules (CRITICAL):',
        '- Tag EACH track individually by its actual musical arrangement, tempo, and mood. NEVER copy one generic artist/album template across contrasting songs (e.g. separate upbeat dance/rock anthems from slow ballads).',
        '- Place the 2 most defining moods and 2 most defining scenes first (at most 2 each).',
        '- Live versions (excluding unplugged/acoustic/piano): bump energy by +1 (max 5).',
        '- Remix / Club / Dub versions: energy >= 4, tempo >= 4, include "party" in scenes.',
        '- Instrumental / Karaoke / Backing tracks: set language="instrumental" and vocalType="none".',
        '- Formal instrumental album tracks (e.g. OST scores, artistic ambient/electronic tracks) deserve normal high confidence (0.85-0.95).',
        '- Non-song audio ONLY (Intro, Outro, Interlude, Skit, Voice Memo, radio jingles, alarms, spoken talk) or severely corrupted/unidentifiable metadata: set confidence <= 0.45.',
        '',
        'Allowed vocabularies:',
        `- primaryGenre (1 value, required): ${PRIMARY_GENRES.join(', ')}`,
        `- subGenres (1 to 3 values): ${SUB_GENRES.join(', ')}`,
        `- moods (1 to 2 values): ${SEMANTIC_MOODS.join(', ')}`,
        `- scenes (1 to 2 values): ${SEMANTIC_SCENES.join(', ')}`,
        `- language (1 value): ${SEMANTIC_LANGUAGES.join(', ')}`,
        `- vocalType (1 value): ${VOCAL_TYPES.join(', ')}`,
        `- era (1 value): ${SEMANTIC_ERAS.join(', ')}`,
        '',
        'Numeric scales (integers 1 to 5):',
        '- energy: 1=very calm/ambient, 3=moderate pop/rock, 5=explosive/heavy',
        '- valence: 1=sad/dark/melancholic, 3=neutral/bittersweet, 5=joyful/bright',
        '- tempo: 1=very slow ballad, 3=mid-tempo, 5=fast/driving',
        '- confidence: float 0.0 to 1.0 (use <= 0.45 for non-song tracks or unidentifiable/corrupted metadata)',
        '',
        'Output format (strict JSON object, no markdown fences):',
        '{"items":[{"musicId":"...","primaryGenre":"...","subGenres":["..."],"moods":["..."],"scenes":["..."],"energy":3,"valence":3,"tempo":3,"language":"zh","vocalType":"male","era":"2000s","confidence":0.9}]}',
    ].join('\n')
}

export function buildTaggingUserPrompt(batch: SemanticExportBatch): string {
    const compactTracks = batch.tracks.map((t) => ({
        musicId: t.musicId,
        title: t.title,
        artist: t.artist,
        album: t.album,
        ...(t.year ? { year: t.year } : {}),
        ...(t.rawGenre ? { rawGenre: t.rawGenre } : {}),
        ...(t.lyricSnippet ? { lyricSnippet: t.lyricSnippet } : {}),
    }))
    return JSON.stringify({
        schemaVersion: SEMANTIC_SCHEMA_VERSION,
        batchId: batch.batchId,
        albumContext: batch.album,
        tracks: compactTracks,
    })
}

export function isPrimaryGenre(value: string): value is PrimaryGenre {
    return PRIMARY_GENRE_SET.has(value)
}

export function resolvePrimaryGenreFromRaw(rawGenre?: string): PrimaryGenre | null {
    if (!rawGenre) return null
    const tok = normToken(rawGenre)
    if (PRIMARY_GENRE_SET.has(tok)) return tok as PrimaryGenre
    if (PRIMARY_GENRE_ALIASES[tok]) return PRIMARY_GENRE_ALIASES[tok]
    const lower = rawGenre.trim().toLowerCase()
    if (PRIMARY_GENRE_ALIASES[lower]) return PRIMARY_GENRE_ALIASES[lower]
    if (lower.includes('country')) return 'country'
    if (lower.includes('rock')) return 'rock'
    if (lower.includes('folk')) return 'folk'
    if (lower.includes('jazz')) return 'jazz'
    if (lower.includes('hip') || lower.includes('rap')) return 'hiphop'
    if (lower.includes('soundtrack') || lower.includes('ost')) return 'ost'
    if (lower.includes('electronic') || lower.includes('edm')) return 'electronic'
    if (lower.includes('classical')) return 'classical'
    if (lower.includes('metal')) return 'metal'
    if (lower.includes('blues')) return 'blues'
    if (lower.includes('indie') || lower.includes('alternative')) return 'indie'
    if (lower.includes('pop') || lower.includes('流行')) return 'pop'
    return null
}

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
