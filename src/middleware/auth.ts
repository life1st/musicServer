import crypto from 'crypto'
import { Context, Next } from 'koa'
import type { AuthMode, AuthUserInfo } from '../types/analytics'
import { parseUserTokensEnv, sanitizeUserId } from '../utils/analytics'

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

const PERSONALIZED_PREFIXES = [
    '/api/auth',
    '/api/play-events',
    '/api/stats',
    '/api/recommendations',
    '/api/reports',
]

const timingSafeMatch = (expected: string, actual: string): boolean => {
    const expectedBuf = Buffer.from(expected, 'utf-8')
    const actualBuf = Buffer.from(actual, 'utf-8')
    if (expectedBuf.length !== actualBuf.length) {
        return false
    }
    return crypto.timingSafeEqual(expectedBuf, actualBuf)
}

function extractRequestToken(ctx: Context): string {
    const authHeader = typeof ctx.headers.authorization === 'string'
        ? ctx.headers.authorization
        : ''
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim())
    if (bearerMatch) {
        return bearerMatch[1].trim()
    }
    return typeof ctx.headers['x-auth-token'] === 'string'
        ? ctx.headers['x-auth-token'].trim()
        : ''
}

export function resolveRequestAuth(ctx: Context): {
    authorized: boolean
    user: AuthUserInfo
} {
    const multiUsers = parseUserTokensEnv(process.env.MUSIC_SERVER_USER_TOKENS)
    const singleToken = (process.env.MUSIC_SERVER_AUTH_TOKEN || '').trim()
    const headerToken = extractRequestToken(ctx)

    if (multiUsers.length > 0) {
        for (const entry of multiUsers) {
            if (headerToken && timingSafeMatch(entry.token, headerToken)) {
                return {
                    authorized: true,
                    user: {
                        userId: entry.userId,
                        displayName: entry.displayName,
                        authMode: 'multi_user',
                    },
                }
            }
        }
        const matchedLegacySingleToken = Boolean(
            singleToken && headerToken && timingSafeMatch(singleToken, headerToken)
        )
        if (matchedLegacySingleToken) {
            return {
                authorized: true,
                user: {
                    userId: 'default',
                    displayName: 'default',
                    authMode: 'multi_user',
                },
            }
        }
        return {
            authorized: false,
            user: {
                userId: 'default',
                displayName: 'default',
                authMode: 'multi_user',
            },
        }
    }

    if (singleToken) {
        const matched = Boolean(headerToken && timingSafeMatch(singleToken, headerToken))
        const rawUserHeader = typeof ctx.headers['x-music-user'] === 'string'
            ? ctx.headers['x-music-user']
            : ''
        const resolvedId = matched && rawUserHeader ? sanitizeUserId(rawUserHeader) : 'default'
        return {
            authorized: matched,
            user: {
                userId: resolvedId,
                displayName: rawUserHeader.trim() || resolvedId,
                authMode: 'single_token',
            },
        }
    }

    return {
        authorized: true,
        user: resolveOpenModeUser(ctx),
    }
}

function resolveOpenModeUser(ctx: Context): AuthUserInfo {
    const rawUserHeader = typeof ctx.headers['x-music-user'] === 'string'
        ? ctx.headers['x-music-user']
        : ''
    const userId = sanitizeUserId(rawUserHeader)
    return {
        userId,
        displayName: rawUserHeader.trim() || userId,
        authMode: 'open',
    }
}

export function getRequestUserId(ctx: Context): string {
    return typeof ctx.state?.userId === 'string' && ctx.state.userId
        ? ctx.state.userId
        : 'default'
}

export function getRequestAuthUser(ctx: Context): AuthUserInfo {
    const authMode: AuthMode =
        ctx.state?.authMode === 'multi_user' || ctx.state?.authMode === 'single_token'
            ? ctx.state.authMode
            : 'open'
    const userId = getRequestUserId(ctx)
    const displayName =
        typeof ctx.state?.userDisplayName === 'string' && ctx.state.userDisplayName
            ? ctx.state.userDisplayName
            : userId
    return { userId, displayName, authMode }
}

export const authMiddleware = async (ctx: Context, next: Next) => {
    const reqPath = ctx.path || ''
    const { authorized, user } = resolveRequestAuth(ctx)

    if (authorized) {
        ctx.state.userId = user.userId
        ctx.state.userDisplayName = user.displayName
        ctx.state.authMode = user.authMode
    } else {
        ctx.state.userId = 'default'
        ctx.state.userDisplayName = 'default'
        ctx.state.authMode = user.authMode
    }

    if (user.authMode === 'open') {
        await next()
        return
    }

    if (isRequestAuthRequired(reqPath, ctx.method) && !authorized) {
        ctx.status = 401
        ctx.body = { error: 'Unauthorized' }
        return
    }

    await next()
}

function isRequestAuthRequired(reqPath: string, method: string): boolean {
    const isPersonalizedEndpoint = PERSONALIZED_PREFIXES.some(
        (prefix) => reqPath === prefix || reqPath.startsWith(`${prefix}/`)
    )
    if (isPersonalizedEndpoint) {
        return true
    }
    const isProtectedPrefix = reqPath.startsWith('/api') || reqPath.startsWith('/file')
    const isWriteMethod = !SAFE_METHODS.has(method.toUpperCase())
    return isProtectedPrefix && isWriteMethod
}
