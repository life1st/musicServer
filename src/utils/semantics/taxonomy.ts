import crypto from 'crypto'
import type { Music } from '../../types/Music'
import {
    PRIMARY_GENRES,
    SEMANTIC_ERAS,
    SEMANTIC_LANGUAGES,
    SEMANTIC_MOODS,
    SEMANTIC_SCENES,
    SUB_GENRES,
    VOCAL_TYPES,
    type PrimaryGenre,
    type SemanticEra,
    type SemanticLanguage,
    type SubGenre,
} from '../../types/semantics'

export const PRIMARY_GENRE_SET = new Set<string>(PRIMARY_GENRES)
export const SUB_GENRE_SET = new Set<string>(SUB_GENRES)
export const MOOD_SET = new Set<string>(SEMANTIC_MOODS)
export const SCENE_SET = new Set<string>(SEMANTIC_SCENES)
export const LANGUAGE_SET = new Set<string>(SEMANTIC_LANGUAGES)
export const VOCAL_TYPE_SET = new Set<string>(VOCAL_TYPES)
export const ERA_SET = new Set<string>(SEMANTIC_ERAS)

export const PRIMARY_GENRE_ALIASES: Record<string, PrimaryGenre> = {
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

export const SUB_GENRE_ALIASES: Record<string, SubGenre> = {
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

export const LANGUAGE_ALIASES: Record<string, SemanticLanguage> = {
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

export function normToken(v: unknown): string {
    return String(v ?? '')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_')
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
