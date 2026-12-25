import { describe, it, expect } from 'vitest'
import type { Context } from 'koa'
import { authMiddleware, getRequestAuthUser, resolveRequestAuth } from '../../src/middleware/auth'
import {
    computeLocalTimeParts,
    normalizePlayEventInput,
    parseUserTokensEnv,
} from '../../src/utils/analytics'

function createMockCtx(overrides: {
    path?: string
    method?: string
    headers?: Record<string, string>
}): Context {
    return {
        path: overrides.path ?? '/api/play-events/batch',
        method: overrides.method ?? 'POST',
        headers: overrides.headers ?? {},
        state: {},
        status: 200,
        body: undefined,
    } as unknown as Context
}

describe('analytics & auth pure utils', () => {
    it('parses MUSIC_SERVER_USER_TOKENS and enforces multi-user auth isolation', async () => {
        const parsedPairs = parseUserTokensEnv('alice|Alice:tok_a, bob:tok_b')
        expect(parsedPairs).toHaveLength(2)
        expect(parsedPairs[0].userId).toBe('alice')
        expect(parsedPairs[0].displayName).toBe('Alice')
        expect(parsedPairs[1].userId).toBe('bob')

        const parsedJson = parseUserTokensEnv('{"charlie":"tok_c"}')
        expect(parsedJson).toHaveLength(1)
        expect(parsedJson[0].userId).toBe('charlie')

        const prevMulti = process.env.MUSIC_SERVER_USER_TOKENS
        const prevSingle = process.env.MUSIC_SERVER_AUTH_TOKEN
        try {
            process.env.MUSIC_SERVER_USER_TOKENS = 'alice|Alice:tok_a,bob:tok_b'
            delete process.env.MUSIC_SERVER_AUTH_TOKEN

            const ctxAlice = createMockCtx({
                path: '/api/stats/overview',
                method: 'GET',
                headers: { authorization: 'Bearer tok_a' },
            })
            let nextCalled = false
            await authMiddleware(ctxAlice, async () => {
                nextCalled = true
            })
            expect(nextCalled).toBe(true)
            expect(getRequestAuthUser(ctxAlice)).toEqual({
                userId: 'alice',
                displayName: 'Alice',
                authMode: 'multi_user',
            })

            // Unauthorized GET on personalized endpoint must be rejected with 401
            const ctxUnauth = createMockCtx({
                path: '/api/stats/overview',
                method: 'GET',
                headers: {},
            })
            nextCalled = false
            await authMiddleware(ctxUnauth, async () => {
                nextCalled = true
            })
            expect(nextCalled).toBe(false)
            expect(ctxUnauth.status).toBe(401)

            // Open mode with X-Music-User
            delete process.env.MUSIC_SERVER_USER_TOKENS
            const ctxOpen = createMockCtx({
                path: '/api/auth/me',
                method: 'GET',
                headers: { 'x-music-user': 'member_1' },
            })
            const resolved = resolveRequestAuth(ctxOpen)
            expect(resolved.authorized).toBe(true)
            expect(resolved.user.userId).toBe('member_1')
            expect(resolved.user.authMode).toBe('open')
        } finally {
            if (prevMulti === undefined) delete process.env.MUSIC_SERVER_USER_TOKENS
            else process.env.MUSIC_SERVER_USER_TOKENS = prevMulti
            if (prevSingle === undefined) delete process.env.MUSIC_SERVER_AUTH_TOKEN
            else process.env.MUSIC_SERVER_AUTH_TOKEN = prevSingle
        }
    })

    it('computes local time parts using timezone offset', () => {
        const utcTs = Date.UTC(2026, 11, 20, 15, 30, 0) // 2026-12-20 15:30 UTC -> 23:30 UTC+8
        const parts = computeLocalTimeParts(utcTs, 480)
        expect(parts.localDate).toBe('2026-12-20')
        expect(parts.localHour).toBe(23)
    })

    it('normalizes play events for noise filtering and quick skips', () => {
        const utcTs = Date.UTC(2026, 11, 20, 15, 30, 0)
        const noise = normalizePlayEventInput(
            {
                clientEventId: 'evt-noise',
                musicId: 'm1',
                startedAt: utcTs,
                endedAt: utcTs + 1500,
                timezoneOffsetMin: 480,
                playedMs: 1500,
                trackDurationMs: 200_000,
                endReason: 'skipped',
                clientType: 'android',
            },
            'alice',
        )
        expect(noise.status).toBe('ignored')

        const quickSkip = normalizePlayEventInput(
            {
                clientEventId: 'evt-skip',
                musicId: 'm1',
                startedAt: utcTs,
                endedAt: utcTs + 8_000,
                timezoneOffsetMin: 480,
                playedMs: 8_000,
                trackDurationMs: 200_000,
                endReason: 'skipped',
                clientType: 'android',
            },
            'alice',
        )
        expect(quickSkip.status).toBe('ok')
        if (quickSkip.status === 'ok') {
            expect(quickSkip.event.isEffectivePlay).toBe(false)
            expect(quickSkip.event.isQuickSkip).toBe(true)
        }
    })
})
