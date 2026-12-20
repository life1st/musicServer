import path from 'path'
import { DEFAULT_LIMIT } from '../shareCommon/consts'

const REGEXP_META_RE = /[.*+?^${}()|[\]\\]/g

export const escapeRegExp = (input: string): string => {
    return input.replace(REGEXP_META_RE, '\\$&')
}

export const sanitizeSearchQuery = (input: unknown, maxLen = 100): string => {
    if (typeof input !== 'string') {
        if (input === null || input === undefined) {
            return ''
        }
        return String(input).trim().slice(0, maxLen)
    }
    return input.trim().slice(0, maxLen)
}

export const isPathInsideDir = (baseDir: string, targetPath: string): boolean => {
    if (!baseDir || !targetPath) {
        return false
    }
    const resolvedBase = path.resolve(baseDir)
    const resolvedTarget = path.resolve(targetPath)
    return resolvedTarget.startsWith(resolvedBase + path.sep)
}

export const parsePagination = (
    rawPage: unknown,
    rawLimit: unknown,
    defaultLimit = DEFAULT_LIMIT,
    maxLimit = 100,
): { page: number; limit: number } => {
    const parsedPage = Number.parseInt(String(rawPage ?? 0), 10)
    const page = Number.isFinite(parsedPage) && parsedPage >= 0 ? parsedPage : 0

    const parsedLimit = Number.parseInt(String(rawLimit ?? defaultLimit), 10)
    let limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : defaultLimit
    if (limit > maxLimit) {
        limit = maxLimit
    }

    return { page, limit }
}
