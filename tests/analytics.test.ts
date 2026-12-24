import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Context } from 'koa'
import { authMiddleware, getRequestAuthUser, resolveRequestAuth } from '../src/middleware/auth'
import { PlayEventsModel } from '../src/model/playEventsModel'
import {
    computeLocalTimeParts,
    normalizePlayEventInput,
    parseUserTokensEnv,
} from '../src/utils/analytics'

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

async function run() {
    // 1. parseUserTokensEnv & multi-user auth isolation
    const parsedPairs = parseUserTokensEnv('alice|Alice:tok_a, bob:tok_b')
    assert.strictEqual(parsedPairs.length, 2)
    assert.strictEqual(parsedPairs[0].userId, 'alice')
    assert.strictEqual(parsedPairs[0].displayName, 'Alice')
    assert.strictEqual(parsedPairs[1].userId, 'bob')

    const parsedJson = parseUserTokensEnv('{"charlie":"tok_c"}')
    assert.strictEqual(parsedJson.length, 1)
    assert.strictEqual(parsedJson[0].userId, 'charlie')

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
        assert.strictEqual(nextCalled, true)
        assert.deepStrictEqual(getRequestAuthUser(ctxAlice), {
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
        assert.strictEqual(nextCalled, false)
        assert.strictEqual(ctxUnauth.status, 401)

        // Open mode with X-Music-User
        delete process.env.MUSIC_SERVER_USER_TOKENS
        const ctxOpen = createMockCtx({
            path: '/api/auth/me',
            method: 'GET',
            headers: { 'x-music-user': 'member_1' },
        })
        const resolved = resolveRequestAuth(ctxOpen)
        assert.strictEqual(resolved.authorized, true)
        assert.strictEqual(resolved.user.userId, 'member_1')
        assert.strictEqual(resolved.user.authMode, 'open')
    } finally {
        if (prevMulti === undefined) delete process.env.MUSIC_SERVER_USER_TOKENS
        else process.env.MUSIC_SERVER_USER_TOKENS = prevMulti
        if (prevSingle === undefined) delete process.env.MUSIC_SERVER_AUTH_TOKEN
        else process.env.MUSIC_SERVER_AUTH_TOKEN = prevSingle
    }

    // 2. Local time calculation (UTC+8)
    const utcTs = Date.UTC(2026, 11, 20, 15, 30, 0) // 2026-12-20 15:30 UTC -> 23:30 UTC+8
    const parts = computeLocalTimeParts(utcTs, 480)
    assert.strictEqual(parts.localDate, '2026-12-20')
    assert.strictEqual(parts.localHour, 23)

    // 3. Normalization: effective play, quick skip, noise filtering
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
        'alice'
    )
    assert.strictEqual(noise.status, 'ignored')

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
        'alice'
    )
    assert.strictEqual(quickSkip.status, 'ok')
    if (quickSkip.status === 'ok') {
        assert.strictEqual(quickSkip.event.isEffectivePlay, false)
        assert.strictEqual(quickSkip.event.isQuickSkip, true)
    }

    // 4. PlayEventsModel: idempotent batch dedup (3x same clientEventId -> 1 record), user isolation, delete rebuild
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-analytics-test-'))
    const model = new PlayEventsModel(tmpDir)
    try {
        const baseEvent = {
            clientEventId: 'evt-dup-1',
            musicId: 'song-a',
            albumId: 'alb-1',
            startedAt: utcTs,
            endedAt: utcTs + 120_000,
            timezoneOffsetMin: 480,
            playedMs: 120_000,
            trackDurationMs: 200_000,
            endReason: 'completed' as const,
            sourceType: 'playlist' as const,
            sourceId: 'pl-1',
            clientType: 'android' as const,
            isOfflinePlay: true,
        }

        const r1 = await model.ingestBatch('alice', [baseEvent, baseEvent])
        assert.deepStrictEqual(r1.acceptedIds, ['evt-dup-1'])
        assert.deepStrictEqual(r1.duplicateIds, ['evt-dup-1'])

        const r2 = await model.ingestBatch('alice', [baseEvent])
        assert.deepStrictEqual(r2.acceptedIds, [])
        assert.deepStrictEqual(r2.duplicateIds, ['evt-dup-1'])

        // Bob can ingest his own event independently and cannot see Alice's events
        const rBob = await model.ingestBatch('bob', [
            { ...baseEvent, clientEventId: 'evt-bob-1', musicId: 'song-b' },
        ])
        assert.deepStrictEqual(rBob.acceptedIds, ['evt-bob-1'])

        const aliceList = await model.listEvents('alice', { hydrate: false })
        const bobList = await model.listEvents('bob', { hydrate: false })
        assert.strictEqual(aliceList.total, 1)
        assert.strictEqual(aliceList.list[0].musicId, 'song-a')
        assert.strictEqual(bobList.total, 1)
        assert.strictEqual(bobList.list[0].musicId, 'song-b')

        const aliceStats = await model.getUserTrackStats('alice')
        assert.strictEqual(aliceStats.length, 1)
        assert.strictEqual(aliceStats[0].totalPlayCount, 1)
        assert.strictEqual(aliceStats[0].totalPlayedMs, 120_000)
        assert.strictEqual(aliceStats[0].completeCount, 1)
        assert.strictEqual(aliceStats[0].hourBuckets[23], 1)

        // Bob cannot delete Alice's event
        const crossDelete = await model.deleteEvent('bob', aliceList.list[0].id)
        assert.strictEqual(crossDelete, false)

        // Alice deletes her own event -> stats cleanly removed
        const selfDelete = await model.deleteEvent('alice', aliceList.list[0].id)
        assert.strictEqual(selfDelete, true)
        const afterStats = await model.getUserTrackStats('alice')
        assert.strictEqual(afterStats.length, 0)

        // Non-normal context (rec:energy_boost) at 03:30 UTC+8 must NOT pollute hourBuckets[3],
        // while still recording PlayEvent & totalPlayCount normally.
        const lateNightTs = Date.UTC(2026, 11, 20, 19, 30, 0) // 03:30 UTC+8 (localHour = 3)
        await model.ingestBatch('alice', [
            {
                ...baseEvent,
                clientEventId: 'evt-energy-1',
                musicId: 'song-energy',
                startedAt: lateNightTs,
                endedAt: lateNightTs + 180_000,
                playedMs: 180_000,
                sourceType: 'recommendation' as const,
                sourceId: 'rec:energy_boost',
            },
            {
                ...baseEvent,
                clientEventId: 'evt-normal-1',
                musicId: 'song-calm',
                startedAt: lateNightTs + 200_000,
                endedAt: lateNightTs + 380_000,
                playedMs: 180_000,
                sourceType: 'recommendation' as const,
                sourceId: 'rec:time_slot',
            },
        ])
        const pollutionStats = await model.getUserTrackStats('alice')
        const energyStat = pollutionStats.find((s) => s.musicId === 'song-energy')
        const calmStat = pollutionStats.find((s) => s.musicId === 'song-calm')
        assert.ok(energyStat, 'energy_boost play should still be tracked in UserTrackStats')
        assert.strictEqual(energyStat.totalPlayCount, 1)
        assert.strictEqual(energyStat.hourBuckets[3], 0, 'energy_boost must not pollute hourBuckets[3]')
        assert.ok(calmStat)
        assert.strictEqual(calmStat.totalPlayCount, 1)
        assert.strictEqual(calmStat.hourBuckets[3], 1, 'normal time_slot play should write hourBuckets[3]')
    } finally {
        model.stopAutocompaction()
        fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    console.log('analytics Phase 1 tests passed')
}

run().catch((err) => {
    console.error(err)
    process.exit(1)
})
