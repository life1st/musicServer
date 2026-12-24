import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Music } from '../src/types/Music'
import { PlayEventsModel } from '../src/model/playEventsModel'
import { RecommendationsModel } from '../src/model/recommendationsModel'
import { RecommendationsService } from '../src/controller/recommendations'
import {
    diversifyCandidates,
    generateDailyRecommendations,
    generateRediscoverRecommendations,
    generateTimeSlotRecommendations,
    generateTopPlayedRecommendations,
    generateUnheardExploreRecommendations,
    getTimeSlotMeta,
} from '../src/utils/recommendations'

function makeTrack(id: string, artist: string, albumId: string, genre = 'Pop', year = '2020'): Music {
    return {
        id,
        path: `/music/${id}.mp3`,
        title: `Title ${id}`,
        artist,
        album: `Album ${albumId}`,
        albumId,
        genre,
        year,
        size: 1000,
        extraInfo: {},
    }
}

async function run() {
    // 1. Time slot mapping
    assert.strictEqual(getTimeSlotMeta(8).slot, 'morning')
    assert.strictEqual(getTimeSlotMeta(14).slot, 'afternoon')
    assert.strictEqual(getTimeSlotMeta(20).slot, 'evening')
    assert.strictEqual(getTimeSlotMeta(23).slot, 'late_night')
    assert.strictEqual(getTimeSlotMeta(2).slot, 'late_night')

    // 2. Artist/album diversification
    const tracks: Music[] = [
        makeTrack('t1', 'Jay', 'a1', 'Pop', '2004'),
        makeTrack('t2', 'Jay', 'a1', 'Pop', '2004'),
        makeTrack('t3', 'Jay', 'a1', 'Pop', '2004'),
        makeTrack('t4', 'Jay', 'a2', 'Pop', '2005'),
        makeTrack('t5', 'Eason', 'a3', 'Pop', '2006'),
        makeTrack('t6', 'Eason', 'a4', 'Rock', '2007'),
        makeTrack('t7', 'JJ', 'a5', 'Pop', '2008'),
        makeTrack('t8', 'GEM', 'a6', 'Pop', '2015'),
    ]
    const diversified = diversifyCandidates(
        tracks.map((m, idx) => ({ music: m, score: 100 - idx, reason: 'test' })),
        6,
        3,
        2
    )
    assert.strictEqual(diversified.length, 6)
    const jayCount = diversified.filter((c) => c.music.artist === 'Jay').length
    const a1Count = diversified.filter((c) => c.music.albumId === 'a1').length
    assert.ok(jayCount <= 3, `expected <=3 Jay tracks, got ${jayCount}`)
    assert.ok(a1Count <= 2, `expected <=2 a1 tracks, got ${a1Count}`)

    // 3. End-to-end RecommendationsService: cold start, 5 scenes, snapshot consistency, refresh, Pin isolation
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-rec-test-'))
    const eventsModel = new PlayEventsModel(tmpDir)
    const recModel = new RecommendationsModel(tmpDir)
    const service = new RecommendationsService(eventsModel, recModel, async () => tracks)

    try {
        const now = Date.UTC(2026, 11, 20, 14, 0, 0) // 22:00 UTC+8 (late_night)
        const dayMs = 24 * 60 * 60 * 1000

        // Cold start returns balanced sample without crashing
        const coldDaily = await service.getRecommendationPlaylist('alice', 'daily', {
            localDate: '2026-12-20',
            localHour: 22,
            now,
        })
        assert.strictEqual(coldDaily.kind, 'recommended')
        assert.strictEqual(coldDaily.id, 'rec:daily')
        assert.ok(coldDaily.musicIds.length > 0)

        // Seed play history for alice:
        // - t1: played 4 times 30 days ago (rediscover candidate)
        // - t5: played 6 times in last 5 days at 22:00 (top_played + late_night)
        // - t6: quick-skipped 3 times (should be demoted)
        const events = []
        for (let i = 0; i < 4; i += 1) {
            events.push({
                clientEventId: `old-t1-${i}`,
                musicId: 't1',
                albumId: 'a1',
                startedAt: now - 30 * dayMs + i * 300_000,
                endedAt: now - 30 * dayMs + i * 300_000 + 180_000,
                timezoneOffsetMin: 480,
                playedMs: 180_000,
                trackDurationMs: 200_000,
                endReason: 'completed' as const,
                clientType: 'android' as const,
            })
        }
        for (let i = 0; i < 6; i += 1) {
            events.push({
                clientEventId: `recent-t5-${i}`,
                musicId: 't5',
                albumId: 'a3',
                startedAt: now - 2 * dayMs - i * 300_000,
                endedAt: now - 2 * dayMs - i * 300_000 + 190_000,
                timezoneOffsetMin: 480,
                playedMs: 190_000,
                trackDurationMs: 200_000,
                endReason: 'completed' as const,
                clientType: 'android' as const,
            })
        }
        for (let i = 0; i < 3; i += 1) {
            events.push({
                clientEventId: `skip-t6-${i}`,
                musicId: 't6',
                albumId: 'a4',
                startedAt: now - 1 * dayMs - i * 60_000,
                endedAt: now - 1 * dayMs - i * 60_000 + 5_000,
                timezoneOffsetMin: 480,
                playedMs: 5_000,
                trackDurationMs: 200_000,
                endReason: 'skipped' as const,
                clientType: 'android' as const,
            })
        }
        await eventsModel.ingestBatch('alice', events)

        const stats = await eventsModel.getUserTrackStats('alice')
        const recent = await eventsModel.getUserEvents('alice', { since: now - 31 * dayMs })
        const ctx = { allMusics: tracks, trackStats: stats, recentEvents: recent, now, seed: 42, localHour: 22 }

        const top7d = generateTopPlayedRecommendations(ctx, '7d')
        assert.strictEqual(top7d[0].music.id, 't5')

        const rediscover = generateRediscoverRecommendations(ctx)
        assert.strictEqual(rediscover[0].music.id, 't1')

        const unheard = generateUnheardExploreRecommendations(ctx)
        assert.ok(unheard.every((c) => c.music.id !== 't1' && c.music.id !== 't5' && c.music.id !== 't6'))
        // t2/t3/t4 share artist 'Jay' with t1 so they should be prioritized
        assert.ok(['t2', 't3', 't4'].includes(unheard[0].music.id))

        const daily1 = generateDailyRecommendations(ctx)
        const daily2 = generateDailyRecommendations(ctx)
        assert.deepStrictEqual(
            daily1.map((c) => c.music.id),
            daily2.map((c) => c.music.id)
        )

        const slot = generateTimeSlotRecommendations(ctx)
        assert.ok(slot.length > 0)

        // Snapshot consistency & Pin multi-user isolation
        const overview1 = await service.getOverview('alice', { localDate: '2026-12-20', localHour: 22, now })
        assert.strictEqual(overview1.length, 7)
        assert.strictEqual(overview1[1].scene, 'time_slot')
        assert.strictEqual(overview1[2].scene, 'energy_boost')
        assert.strictEqual(overview1.every((p) => p.pinned === false), true)

        // Daytime non-slump hour puts energy_boost at the end
        const overviewMorning = await service.getOverview('alice', { localDate: '2026-12-20', localHour: 9, now })
        assert.strictEqual(overviewMorning[overviewMorning.length - 1].scene, 'energy_boost')

        await service.pinScene('alice', 'daily')
        await service.pinScene('alice', 'rediscover')
        const alicePins = await service.getPinnedPlaylists('alice', { localDate: '2026-12-20', localHour: 22, now })
        const bobPins = await service.getPinnedPlaylists('bob', { localDate: '2026-12-20', localHour: 22, now })
        assert.deepStrictEqual(
            alicePins.map((p) => p.id),
            ['rec:daily', 'rec:rediscover']
        )
        assert.strictEqual(alicePins[0].pinned, true)
        assert.strictEqual(bobPins.length, 0)

        await service.unpinScene('alice', 'daily')
        const alicePinsAfter = await service.getPinnedPlaylists('alice', { localDate: '2026-12-20', localHour: 22, now })
        assert.deepStrictEqual(
            alicePinsAfter.map((p) => p.id),
            ['rec:rediscover']
        )
    } finally {
        eventsModel.stopAutocompaction()
        recModel.stopAutocompaction()
        fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    console.log('recommendations Phase 2 tests passed')
}

run().catch((err) => {
    console.error(err)
    process.exit(1)
})
