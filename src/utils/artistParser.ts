import crypto from 'crypto'

export type MetaIssue =
    | 'mojibake_artist'
    | 'mojibake_title'
    | 'mojibake_album'
    | 'missing_artist'

export interface SanitizeTextResult {
    value: string;
    repaired: boolean;
    suspicious: boolean;
}

export interface ParsedArtistInfo {
    displayArtist: string;
    artistNames: string[];
    artistIds: string[];
    albumArtistName: string;
    albumArtistIds: string[];
    isCompilation: boolean;
    isUnknown: boolean;
    metaIssues: MetaIssue[];
}

export interface ParseArtistOptions {
    whitelist?: Set<string>;
    aliases?: Map<string, string>;
}

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFEFF\u200B-\u200D]/g
const MULTI_SPACE_RE = /\s+/g
const CJK_RE = /[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF]/g
const CJK_COMMON_RE = /[\u4E00-\u9FFF]/g
const HIGH_LATIN_RE = /[\u0080-\u00FF]/g
const ADJACENT_HIGH_LATIN_RE = /[\u0080-\u00FF]{2,}/
const REPLACEMENT_CHAR_RE = /\uFFFD/
const EUROPEAN_DIACRITIC_SINGLE_RE = /[A-Za-z][\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF][A-Za-z]/

export const COMPILATION_DISPLAY_NAME = '群星'
export const UNKNOWN_ARTIST_DISPLAY_NAME = '未知歌手'

const COMPILATION_NORMALIZED_SET = new Set([
    '群星',
    'various artists',
    'various artist',
    'various',
    'v.a.',
    'v.a',
    'va',
    '合辑',
    '合集',
    '群星合辑',
    '原声带',
    '影视原声',
    '电影原声',
    '原声大碟',
    'ost',
    'soundtrack',
    'original soundtrack',
    'movie soundtrack',
    'compilation',
])

const UNKNOWN_NORMALIZED_SET = new Set([
    'unknown',
    'unknown artist',
    '未知',
    '未知歌手',
    '未知艺术家',
    '佚名',
    'none',
    'n/a',
    'null',
    'undefined',
])

export const DEFAULT_UNSPLITTABLE_ARTISTS: readonly string[] = [
    'AC/DC',
    'Simon & Garfunkel',
    "Guns N' Roses",
    'Earth, Wind & Fire',
    'Hall & Oates',
    'Tears for Fears',
    'Florence + The Machine',
    'Above & Beyond',
    'Chase & Status',
    'Mumford & Sons',
    'Of Monsters and Men',
    'Belle and Sebastian',
    'Iron & Wine',
    'She & Him',
    'Tegan and Sara',
    'Angus & Julia Stone',
    'Kool & The Gang',
    'Brooks & Dunn',
    'Dan + Shay',
    'Chloe x Halle',
    'Crosby, Stills, Nash & Young',
    'Emerson, Lake & Palmer',
    'Peter, Paul and Mary',
    'S.H.E',
    'F.I.R.',
    'F.I.R',
    '五月天',
    '动力火车',
    '纵贯线',
    '凤凰传奇',
    '房东的猫',
    '告五人',
    '落日飞车',
    '万能青年旅店',
    '新裤子',
    '二手玫瑰',
    '水木年华',
    '牛奶咖啡',
    '筷子兄弟',
    '好妹妹',
    '黑豹乐队',
    '唐朝乐队',
    '零点乐队',
    '飞儿乐团',
    '羽泉',
    '羽·泉',
    'm-flo',
    "B'z",
    'back number',
    'Mrs. GREEN APPLE',
    'ONE OK ROCK',
    'Official髭男dism',
    'King Gnu',
    '(G)I-DLE',
    'f(x)',
    'S.E.S.',
]

const DEFAULT_WHITELIST_LOWER = new Set(DEFAULT_UNSPLITTABLE_ARTISTS.map(s => s.toLowerCase()))

const DECODER_CACHE = new Map<string, TextDecoder | null>()
const getDecoder = (encoding: string): TextDecoder | null => {
    if (DECODER_CACHE.has(encoding)) {
        return DECODER_CACHE.get(encoding) ?? null
    }
    try {
        const decoder = new TextDecoder(encoding, { fatal: false })
        DECODER_CACHE.set(encoding, decoder)
        return decoder
    } catch {
        DECODER_CACHE.set(encoding, null)
        return null
    }
}

export const coerceRawTagString = (value: unknown): string => {
    if (typeof value === 'string') return value
    if (typeof value === 'number' || typeof value === 'boolean') return String(value)
    if (Array.isArray(value)) {
        return value.map(coerceRawTagString).filter(Boolean).join(' / ')
    }
    if (value && typeof value === 'object' && 'text' in value) {
        const text = (value as { text?: unknown }).text
        if (typeof text === 'string') return text
    }
    return ''
}

const isPureLatin1Range = (str: string): boolean => {
    for (let i = 0; i < str.length; i++) {
        if (str.charCodeAt(i) > 0xFF) return false
    }
    return true
}

const toLatin1Bytes = (str: string): Uint8Array => {
    const bytes = new Uint8Array(str.length)
    for (let i = 0; i < str.length; i++) {
        bytes[i] = str.charCodeAt(i) & 0xFF
    }
    return bytes
}

const scoreDecodedCandidate = (decoded: string, encodingPriority: number): number => {
    if (!decoded) return -1
    if (REPLACEMENT_CHAR_RE.test(decoded)) return -1
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(decoded)) return -1

    const cjkMatches = decoded.match(CJK_RE)
    const cjkCount = cjkMatches ? cjkMatches.length : 0
    if (cjkCount === 0) return -1

    const commonCjkMatches = decoded.match(CJK_COMMON_RE)
    const commonCjkCount = commonCjkMatches ? commonCjkMatches.length : 0
    const highLatinLeft = (decoded.match(HIGH_LATIN_RE) || []).length
    const nonSpaceLen = decoded.replace(/\s+/g, '').length || 1
    const cjkRatio = cjkCount / nonSpaceLen

    if (cjkRatio < 0.25 && cjkCount < 2) return -1

    return commonCjkCount * 3 + cjkCount * 2 - highLatinLeft * 4 + encodingPriority
}

/**
 * Attempts to repair legacy ID3v1/v2.3 tags where GBK/GB18030/Big5/Shift_JIS bytes
 * were mis-decoded as ISO-8859-1 (Latin-1).
 */
export const tryRepairMojibake = (input: string): { value: string; repaired: boolean } => {
    if (!input || !isPureLatin1Range(input)) {
        return { value: input, repaired: false }
    }

    const highMatches = input.match(HIGH_LATIN_RE)
    if (!highMatches || highMatches.length < 2) {
        return { value: input, repaired: false }
    }

    // Protect normal European diacritic names like "Céline Dion", "Björk", "Sigur Rós"
    // where accented Latin letters appear singly inside ASCII words rather than in byte pairs.
    const hasAdjacentHighBytes = ADJACENT_HIGH_LATIN_RE.test(input)
    if (!hasAdjacentHighBytes && EUROPEAN_DIACRITIC_SINGLE_RE.test(input)) {
        return { value: input, repaired: false }
    }

    const bytes = toLatin1Bytes(input)
    const candidates: Array<{ encoding: string; priority: number }> = [
        { encoding: 'gb18030', priority: 2 },
        { encoding: 'big5', priority: 1 },
        { encoding: 'shift_jis', priority: 0 },
    ]

    let bestText = ''
    let bestScore = -1

    for (const { encoding, priority } of candidates) {
        const decoder = getDecoder(encoding)
        if (!decoder) continue
        const decoded = decoder.decode(bytes).replace(CONTROL_CHARS_RE, '').trim()
        const score = scoreDecodedCandidate(decoded, priority)
        if (score > bestScore) {
            bestScore = score
            bestText = decoded
        }
    }

    if (bestScore > 0 && bestText) {
        return { value: bestText.normalize('NFC'), repaired: true }
    }

    return { value: input, repaired: false }
}

export const isSuspiciousMojibake = (text: string): boolean => {
    if (!text) return false
    if (REPLACEMENT_CHAR_RE.test(text)) return true
    if (isPureLatin1Range(text) && ADJACENT_HIGH_LATIN_RE.test(text)) {
        const highCount = (text.match(HIGH_LATIN_RE) || []).length
        const nonSpaceLen = text.replace(/\s+/g, '').length || 1
        if (highCount / nonSpaceLen >= 0.4) {
            return true
        }
    }
    return false
}

export const sanitizeTagText = (raw: unknown): SanitizeTextResult => {
    const coerced = coerceRawTagString(raw)
        .replace(CONTROL_CHARS_RE, '')
        .replace(MULTI_SPACE_RE, ' ')
        .trim()
        .normalize('NFC')

    if (!coerced) {
        return { value: '', repaired: false, suspicious: false }
    }

    const { value, repaired } = tryRepairMojibake(coerced)
    const cleaned = value.replace(MULTI_SPACE_RE, ' ').trim()
    const suspicious = !repaired && isSuspiciousMojibake(cleaned)

    return {
        value: cleaned,
        repaired,
        suspicious,
    }
}

export const normalizeArtistKey = (name: string): string => {
    return (name || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(MULTI_SPACE_RE, ' ')
        .trim()
}

export const computeArtistId = (name: string): string => {
    const key = normalizeArtistKey(name)
    return crypto.createHash('md5').update(key).digest('hex').slice(0, 16)
}

export const isCompilationArtistName = (name: string): boolean => {
    return COMPILATION_NORMALIZED_SET.has(normalizeArtistKey(name))
}

export const isUnknownArtistName = (name: string): boolean => {
    const key = normalizeArtistKey(name)
    return !key || UNKNOWN_NORMALIZED_SET.has(key)
}

const buildProtectedPatterns = (whitelist?: Set<string>): string[] => {
    const merged = new Set<string>(DEFAULT_UNSPLITTABLE_ARTISTS)
    if (whitelist) {
        for (const item of whitelist) {
            if (item && item.trim()) merged.add(item.trim())
        }
    }
    return Array.from(merged).sort((a, b) => b.length - a.length)
}

const escapeRegex = (str: string): string => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const splitSingleArtistString = (raw: string, whitelist?: Set<string>): string[] => {
    const trimmed = raw.trim()
    if (!trimmed) return []

    const lower = trimmed.toLowerCase()
    if (DEFAULT_WHITELIST_LOWER.has(lower) || whitelist?.has(lower)) {
        return [trimmed]
    }
    if (isCompilationArtistName(trimmed) || isUnknownArtistName(trimmed)) {
        return [trimmed]
    }

    // Protect whitelisted group/band names containing "/", "&", "+", etc.
    const placeholders = new Map<string, string>()
    let working = trimmed
    const protectedList = buildProtectedPatterns(whitelist)
    let placeholderIdx = 0

    for (const entry of protectedList) {
        if (!/[\/&×+x;、]/i.test(entry)) continue
        const re = new RegExp(escapeRegex(entry), 'gi')
        working = working.replace(re, (match) => {
            const token = `__WL_${placeholderIdx++}__`
            placeholders.set(token, match)
            return token
        })
    }

    // Extract parenthesized feat./ft. credits: e.g. "周杰伦 (feat. 梁心颐)" -> "周杰伦 ; 梁心颐"
    working = working.replace(
        /[\(\[（【]\s*(?:feat\.?|ft\.?|featuring|with)\s+([^\)\]）】]+)[\)\]）】]/gi,
        ' ; $1 ',
    )

    // Split on common multi-artist delimiters (also split CJK-adjacent '&' without spaces, e.g. "周杰伦&张惠妹")
    const parts = working.split(
        /\s*(?:;|；|、|／|\/|\s+(?:feat\.?|ft\.?|featuring|with|vs\.?|versus)\s+|\s+[&×+]\s+|(?<=[\u4e00-\u9fff\u3400-\u4dbf])&|&(?=[\u4e00-\u9fff\u3400-\u4dbf])|\s+[xX]\s+)\s*/i,
    )

    const result: string[] = []
    for (let part of parts) {
        part = part.trim()
        if (!part) continue
        for (const [token, original] of placeholders.entries()) {
            if (part.includes(token)) {
                part = part.split(token).join(original)
            }
        }
        part = part.replace(/^[\(\[（【]+|[\)\]）】]+$/g, '').trim()
        if (part) {
            result.push(part)
        }
    }

    return result
}

export const splitArtistNames = (
    input: string | string[] | undefined,
    options?: ParseArtistOptions,
): string[] => {
    if (!input) return []
    const rawItems = Array.isArray(input) ? input : [input]
    const seen = new Set<string>()
    const output: string[] = []

    for (const rawItem of rawItems) {
        const sanitized = sanitizeTagText(rawItem)
        if (!sanitized.value || sanitized.suspicious) continue
        const pieces = splitSingleArtistString(sanitized.value, options?.whitelist)
        for (const piece of pieces) {
            if (isCompilationArtistName(piece) || isUnknownArtistName(piece)) {
                continue
            }
            let canonical = piece
            if (options?.aliases) {
                const mapped = options.aliases.get(normalizeArtistKey(piece))
                if (mapped && mapped.trim()) {
                    canonical = mapped.trim()
                }
            }
            const key = normalizeArtistKey(canonical)
            if (!key || seen.has(key)) continue
            seen.add(key)
            output.push(canonical)
        }
    }

    return output
}

export const parseArtistMetadata = (
    params: {
        artist?: unknown;
        artists?: unknown;
        albumArtist?: unknown;
    },
    options?: ParseArtistOptions,
): ParsedArtistInfo => {
    const metaIssues: MetaIssue[] = []

    const rawArtistSanitized = sanitizeTagText(params.artist)
    const rawAlbumArtistSanitized = sanitizeTagText(params.albumArtist)

    if (rawArtistSanitized.suspicious) {
        metaIssues.push('mojibake_artist')
    }

    const rawArtistsArray: string[] = Array.isArray(params.artists)
        ? params.artists.map(item => sanitizeTagText(item).value).filter(Boolean)
        : []

    const artistInput = rawArtistsArray.length > 1
        ? rawArtistsArray
        : (rawArtistSanitized.value || rawArtistsArray[0] || '')

    const artistNames = rawArtistSanitized.suspicious
        ? []
        : splitArtistNames(artistInput, options)

    const albumArtistNames = rawAlbumArtistSanitized.suspicious
        ? []
        : splitArtistNames(rawAlbumArtistSanitized.value, options)

    const isCompilation =
        isCompilationArtistName(rawAlbumArtistSanitized.value) ||
        (artistNames.length === 0 && isCompilationArtistName(rawArtistSanitized.value))

    const isUnknown = !isCompilation && artistNames.length === 0

    if (isUnknown && !rawArtistSanitized.suspicious) {
        metaIssues.push('missing_artist')
    }

    let displayArtist = ''
    if (isCompilation && artistNames.length === 0) {
        displayArtist = COMPILATION_DISPLAY_NAME
    } else if (rawArtistSanitized.suspicious) {
        displayArtist = ''
    } else if (rawArtistSanitized.value) {
        displayArtist = rawArtistSanitized.value
    } else if (artistNames.length > 0) {
        displayArtist = artistNames.join(' / ')
    }

    let albumArtistName = ''
    if (isCompilationArtistName(rawAlbumArtistSanitized.value)) {
        albumArtistName = COMPILATION_DISPLAY_NAME
    } else if (!rawAlbumArtistSanitized.suspicious && rawAlbumArtistSanitized.value) {
        albumArtistName = rawAlbumArtistSanitized.value
    }

    return {
        displayArtist,
        artistNames,
        artistIds: artistNames.map(computeArtistId),
        albumArtistName,
        albumArtistIds: albumArtistNames.map(computeArtistId),
        isCompilation,
        isUnknown,
        metaIssues,
    }
}
