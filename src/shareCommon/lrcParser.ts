import { LyricLine, LyricMeta, ParsedLrc } from '../types/Lyric'

const TIMESTAMP_GLOBAL_RE = /\[(\d{1,3}):(\d{1,2})(?::(\d{1,2})[.:](\d{1,3})|[.:](\d{1,3}))?\]/g
const META_TAG_RE = /^\[(ti|ar|al|by|offset):(.*)\]$/i
const PURE_BRACKET_TAG_RE = /^\[[a-zA-Z]+:.*\]$/
const INLINE_WORD_TIME_RE = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g

const parseFractionalSeconds = (frac?: string): number => {
    if (!frac) return 0
    if (frac.length === 1) return Number(frac) / 10
    if (frac.length === 2) return Number(frac) / 100
    return Number(frac.slice(0, 3)) / 1000
}

const toSeconds = (
    p1: string,
    p2: string,
    p3?: string,
    p4?: string,
    p5?: string,
): number => {
    const isHourFormat = p3 !== undefined && p4 !== undefined
    const hours = isHourFormat ? Number.parseInt(p1, 10) : 0
    const minutes = isHourFormat ? Number.parseInt(p2, 10) : Number.parseInt(p1, 10)
    const seconds = isHourFormat ? Number.parseInt(p3, 10) : Number.parseInt(p2, 10)
    const frac = parseFractionalSeconds(isHourFormat ? p4 : p5)
    if ([hours, minutes, seconds, frac].some(n => !Number.isFinite(n))) {
        return 0
    }
    return hours * 3600 + minutes * 60 + seconds + frac
}

const cleanLyricText = (text: string): string => {
    return text.replace(INLINE_WORD_TIME_RE, '').trim()
}

export const parseLrc = (raw: string): ParsedLrc => {
    const meta: LyricMeta = {}
    if (!raw || typeof raw !== 'string') {
        return { synced: false, lines: [], plainLines: [], meta }
    }

    const normalized = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
    const rows = normalized.split('\n')
    const timedEntries: Array<{ time: number; text: string; order: number }> = []
    let order = 0

    for (const rawRow of rows) {
        const trimmed = rawRow.trim()
        if (!trimmed) continue

        const metaMatch = META_TAG_RE.exec(trimmed)
        if (metaMatch) {
            const key = metaMatch[1].toLowerCase() as keyof LyricMeta
            const value = metaMatch[2].trim()
            if (key === 'offset') {
                const parsedOffset = Number.parseInt(value, 10)
                if (Number.isFinite(parsedOffset)) {
                    meta.offset = parsedOffset
                }
            } else if (value) {
                meta[key] = value
            }
            continue
        }

        TIMESTAMP_GLOBAL_RE.lastIndex = 0
        const timestamps: number[] = []
        let match: RegExpExecArray | null
        let lastIndex = 0

        while ((match = TIMESTAMP_GLOBAL_RE.exec(rawRow)) !== null) {
            timestamps.push(toSeconds(match[1], match[2], match[3], match[4], match[5]))
            lastIndex = TIMESTAMP_GLOBAL_RE.lastIndex
        }

        if (timestamps.length > 0) {
            const text = cleanLyricText(rawRow.slice(lastIndex))
            if (!text) continue
            for (const time of timestamps) {
                timedEntries.push({ time, text, order: order++ })
            }
        }
    }

    if (timedEntries.length > 0) {
        const offsetSec = (meta.offset || 0) / 1000
        const adjusted = timedEntries
            .map(entry => ({
                ...entry,
                time: Math.max(0, entry.time - offsetSec),
            }))
            .sort((a, b) => {
                if (Math.abs(a.time - b.time) < 1e-6) {
                    return a.order - b.order
                }
                return a.time - b.time
            })

        const lines: LyricLine[] = []
        for (const entry of adjusted) {
            const prev = lines[lines.length - 1]
            if (prev && Math.abs(prev.time - entry.time) < 0.001) {
                if (prev.text !== entry.text && !prev.subLines?.includes(entry.text)) {
                    if (!prev.subLines) {
                        prev.subLines = [entry.text]
                    } else {
                        prev.subLines.push(entry.text)
                    }
                }
            } else {
                lines.push({ time: entry.time, text: entry.text })
            }
        }

        return {
            synced: true,
            lines,
            plainLines: lines.map(l => l.text),
            meta,
        }
    }

    const plainRawLines = rows
        .map(row => row.trim())
        .filter(row => !PURE_BRACKET_TAG_RE.test(row))

    while (plainRawLines.length > 0 && plainRawLines[0] === '') {
        plainRawLines.shift()
    }
    while (plainRawLines.length > 0 && plainRawLines[plainRawLines.length - 1] === '') {
        plainRawLines.pop()
    }

    const plainLines: string[] = []
    for (const line of plainRawLines) {
        if (line === '' && plainLines[plainLines.length - 1] === '') {
            continue
        }
        plainLines.push(line)
    }

    return {
        synced: false,
        lines: [],
        plainLines,
        meta,
    }
}

export const findActiveLyricIndex = (lines: LyricLine[], currentTime: number): number => {
    if (!lines || lines.length === 0 || !Number.isFinite(currentTime)) {
        return -1
    }
    const target = currentTime + 0.005
    if (target < lines[0].time) {
        return -1
    }

    let low = 0
    let high = lines.length - 1
    let result = -1

    while (low <= high) {
        const mid = (low + high) >> 1
        if (lines[mid].time <= target) {
            result = mid
            low = mid + 1
        } else {
            high = mid - 1
        }
    }

    return result
}

export const formatLrcTimestamp = (seconds: number): string => {
    const safeSeconds = Math.max(0, Number.isFinite(seconds) ? seconds : 0)
    const totalCentiseconds = Math.round(safeSeconds * 100)
    const minutes = Math.floor(totalCentiseconds / 6000)
    const secs = Math.floor((totalCentiseconds % 6000) / 100)
    const centis = totalCentiseconds % 100
    const mm = String(minutes).padStart(2, '0')
    const ss = String(secs).padStart(2, '0')
    const cc = String(centis).padStart(2, '0')
    return `[${mm}:${ss}.${cc}]`
}

export const serializeSyltToLrc = (
    items: Array<{ text: string; timeStamp: number }>,
): string => {
    if (!Array.isArray(items) || items.length === 0) {
        return ''
    }

    const lines: string[] = []
    for (const item of items) {
        const text = (item?.text || '').replace(/\r?\n/g, ' ').trim()
        const tsMs = item?.timeStamp
        if (!text || typeof tsMs !== 'number' || !Number.isFinite(tsMs) || tsMs < 0) {
            continue
        }
        lines.push(`${formatLrcTimestamp(tsMs / 1000)}${text}`)
    }
    return lines.join('\n')
}
