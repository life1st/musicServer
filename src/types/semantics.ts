export const SEMANTIC_SCHEMA_VERSION = 1

export const MAX_SUB_GENRES = 3
export const MAX_MOODS = 2
export const MAX_SCENES = 2

export const PRIMARY_GENRES = [
    'pop',
    'rock',
    'folk',
    'country',
    'rnb',
    'hiphop',
    'electronic',
    'jazz',
    'classical',
    'ost',
    'acg',
    'metal',
    'blues',
    'soul_funk',
    'indie',
    'ambient',
    'world',
] as const

export type PrimaryGenre = (typeof PRIMARY_GENRES)[number]

export const SUB_GENRES = [
    // Pop
    'mandopop',
    'cantopop',
    'mandopop_ballad',
    'j_pop',
    'k_pop',
    'city_pop',
    'synth_pop',
    'indie_pop',
    'dream_pop',
    'dance_pop',
    'art_pop',
    'guofeng',
    // Rock & Metal
    'pop_rock',
    'indie_rock',
    'alt_rock',
    'post_rock',
    'britpop',
    'punk_rock',
    'j_rock',
    'hard_rock',
    'progressive_rock',
    'heavy_metal',
    'shoegaze',
    // Folk, Country & Acoustic
    'chinese_folk',
    'indie_folk',
    'country_pop',
    'country_rock',
    'acoustic_ballad',
    'singer_songwriter',
    'chamber_folk',
    // R&B, Soul, Hip-Hop
    'contemporary_rnb',
    'neo_soul',
    'alt_rnb',
    'boom_bap',
    'trap',
    'melodic_rap',
    'jazz_rap',
    'funk',
    // Electronic & Ambient
    'lofi',
    'house',
    'edm',
    'chillwave',
    'downtempo',
    'ambient_electronic',
    'synthwave',
    // Jazz, Classical, OST, ACG
    'smooth_jazz',
    'bossa_nova',
    'piano_solo',
    'orchestral',
    'film_score',
    'game_ost',
    'anime_song',
    'vocaloid',
] as const

export type SubGenre = (typeof SUB_GENRES)[number]

export const SEMANTIC_MOODS = [
    'chill',
    'melancholy',
    'uplifting',
    'energetic',
    'romantic',
    'nostalgic',
    'healing',
    'dreamy',
    'intense',
    'dark',
    'playful',
    'epic',
    'lonely',
    'groovy',
] as const

export type SemanticMood = (typeof SEMANTIC_MOODS)[number]

export const SEMANTIC_SCENES = [
    'late_night',
    'commute',
    'focus',
    'workout',
    'relax',
    'driving',
    'party',
    'rainy_day',
    'morning',
    'sleep',
] as const

export type SemanticScene = (typeof SEMANTIC_SCENES)[number]

export const SEMANTIC_LANGUAGES = [
    'zh',
    'yue',
    'en',
    'ja',
    'ko',
    'instrumental',
    'other',
] as const

export type SemanticLanguage = (typeof SEMANTIC_LANGUAGES)[number]

export const VOCAL_TYPES = [
    'male',
    'female',
    'duet',
    'group',
    'none',
] as const

export type VocalType = (typeof VOCAL_TYPES)[number]

export const SEMANTIC_ERAS = [
    'pre_1980',
    '1980s',
    '1990s',
    '2000s',
    '2010s',
    '2020s',
    'unknown',
] as const

export type SemanticEra = (typeof SEMANTIC_ERAS)[number]

export type SemanticsSource = 'llm' | 'manual' | 'fallback'

export interface TrackSemanticsCore {
    primaryGenre: PrimaryGenre
    subGenres: SubGenre[]
    moods: SemanticMood[]
    scenes: SemanticScene[]
    /** 1 (very calm) to 5 (very intense) */
    energy: number
    /** 1 (sad/dark) to 5 (bright/happy) */
    valence: number
    /** 1 (very slow) to 5 (very fast) */
    tempo: number
    language: SemanticLanguage
    vocalType: VocalType
    era: SemanticEra
    /** 0.0 to 1.0 self-assessed confidence from tagger */
    confidence: number
}

export interface TrackSemanticsRecord extends TrackSemanticsCore {
    musicId: string
    metaHash: string
    schemaVersion: number
    model?: string
    source: SemanticsSource
    taggedAt: number
    updatedAt: number
}

export interface SemanticExportTrackInput {
    musicId: string
    title: string
    artist: string
    artists?: string[]
    album: string
    year?: string
    rawGenre?: string
    lyricSnippet?: string
    metaHash: string
}

export interface SemanticExportBatch {
    batchId: string
    album: string
    albumArtist?: string
    year?: string
    tracks: SemanticExportTrackInput[]
}

export interface SemanticExportPayload {
    schemaVersion: number
    exportedAt: string
    totalTracks: number
    totalBatches: number
    batches: SemanticExportBatch[]
}

export interface SemanticCoverageStats {
    totalTracks: number
    taggedTracks: number
    upToDateTracks: number
    staleTracks: number
    untaggedTracks: number
    manualTracks: number
    avgConfidence: number
    lowConfidenceTracks: number
    primaryGenreCounts: Record<string, number>
}

export const PRIMARY_GENRE_LABELS_ZH: Record<PrimaryGenre, string> = {
    pop: '流行',
    rock: '摇滚',
    folk: '民谣',
    country: '乡村',
    rnb: 'R&B',
    hiphop: '说唱',
    electronic: '电子',
    jazz: '爵士',
    classical: '古典',
    ost: '原声配乐',
    acg: 'ACG',
    metal: '金属',
    blues: '布鲁斯',
    soul_funk: '灵魂/放克',
    indie: '独立音乐',
    ambient: '氛围音乐',
    world: '世界音乐',
}

export interface AvailableGenreItem {
    genre: PrimaryGenre
    label: string
    trackCount: number
    affinityScore: number
}

export const SUB_GENRE_LABELS_ZH: Partial<Record<SubGenre, string>> = {
    mandopop: '华语流行',
    cantopop: '粤语流行',
    mandopop_ballad: '华语抒情',
    j_pop: '日系流行',
    k_pop: '韩系流行',
    city_pop: 'City Pop',
    synth_pop: '合成器流行',
    indie_pop: '独立流行',
    dream_pop: '梦幻流行',
    dance_pop: '流行舞曲',
    art_pop: '艺术流行',
    guofeng: '国风',
    pop_rock: '流行摇滚',
    indie_rock: '独立摇滚',
    alt_rock: '另类摇滚',
    post_rock: '后摇',
    britpop: '英伦摇滚',
    punk_rock: '朋克摇滚',
    j_rock: '日系摇滚',
    hard_rock: '硬摇滚',
    progressive_rock: '前卫摇滚',
    heavy_metal: '重金属',
    shoegaze: '自赏摇滚',
    chinese_folk: '华语民谣',
    indie_folk: '独立民谣',
    country_pop: '乡村流行',
    country_rock: '乡村摇滚',
    acoustic_ballad: '原声民谣',
    singer_songwriter: '唱作人',
    chamber_folk: '室内民谣',
    contemporary_rnb: '当代 R&B',
    neo_soul: '新灵魂乐',
    alt_rnb: '另类 R&B',
    boom_bap: 'Boom Bap',
    trap: 'Trap',
    melodic_rap: '旋律说唱',
    jazz_rap: '爵士说唱',
    funk: '放克',
    lofi: 'Lo-Fi',
    house: 'House',
    edm: '电子舞曲',
    chillwave: '寒潮电子',
    downtempo: '缓拍电子',
    ambient_electronic: '氛围电子',
    synthwave: '合成波',
    smooth_jazz: '柔顺爵士',
    bossa_nova: '波萨诺瓦',
    piano_solo: '钢琴独奏',
    orchestral: '管弦乐',
    film_score: '电影配乐',
    game_ost: '游戏原声',
    anime_song: '动画歌曲',
    vocaloid: 'Vocaloid',
}

export const SEMANTIC_MOOD_LABELS_ZH: Record<SemanticMood, string> = {
    chill: '松弛舒缓',
    melancholy: '伤感忧郁',
    uplifting: '积极昂扬',
    energetic: '高能燃向',
    romantic: '浪漫温柔',
    nostalgic: '怀旧复古',
    healing: '治愈温暖',
    dreamy: '梦幻迷离',
    intense: '激烈张力',
    dark: '暗黑冷峻',
    playful: '轻快俏皮',
    epic: '史诗宏大',
    lonely: '孤独深夜',
    groovy: '律动摇摆',
}
