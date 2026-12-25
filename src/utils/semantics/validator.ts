import {
    MAX_MOODS,
    MAX_SCENES,
    MAX_SUB_GENRES,
    type PrimaryGenre,
    type SemanticEra,
    type SemanticLanguage,
    type SemanticMood,
    type SemanticScene,
    type SubGenre,
    type TrackSemanticsCore,
    type VocalType,
} from '../../types/semantics'
import { clampFloat, clampInt } from '../number'
import {
    deriveEraFromYear,
    ERA_SET,
    LANGUAGE_ALIASES,
    LANGUAGE_SET,
    MOOD_SET,
    normToken,
    PRIMARY_GENRE_ALIASES,
    PRIMARY_GENRE_SET,
    SCENE_SET,
    SUB_GENRE_ALIASES,
    SUB_GENRE_SET,
    VOCAL_TYPE_SET,
} from './taxonomy'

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

    // 9. confidence (rounded to 2 decimal places)
    const confidence = Math.round(clampFloat(raw.confidence, 0, 1, 0.6) * 100) / 100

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
