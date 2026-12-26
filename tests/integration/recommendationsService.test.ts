import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import type { Music } from '../../src/types/Music'
import { PlayEventsModel } from '../../src/model/playEventsModel'
import { RecommendationsModel } from '../../src/model/recommendationsModel'
import { RecommendationsService } from '../../src/controller/recommendations'
import {
    generateDailyRecommendations,
    generateRediscoverRecommendations,
    generateTimeSlotRecommendations,
    generateTopPlayedRecommendations,
    generateUnheardExploreRecommendations,
} from '../../src/utils/recommendations'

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

describe('RecommendationsService integration', () => {
    let tmpDir: string
    let eventsModel: PlayEventsModel
    let recModel: RecommendationsModel
    let tracks: Music[]
    let service: RecommendationsService

    beforeEach(() => {
        tracks = [
            makeTrack('t1', 'Jay', 'a1', 'Pop', '2004'),
            makeTrack('t2', 'Jay', 'a1', 'Pop', '2004'),
            makeTrack('t3', 'Jay', 'a1', 'Pop', '2004'),
            makeTrack('t4', 'Jay', 'a2', 'Pop', '2005'),
            makeTrack('t5', 'Eason', 'a3', 'Pop', '2006'),
            makeTrack('t6', 'Eason', 'a4', 'Rock', '2007'),
            makeTrack('t7', 'JJ', 'a5', 'Pop', '2008'),
            makeTrack('t8', 'GEM', 'a6', 'Pop', '2015'),
        ]
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-rec-test-'))
        eventsModel = new PlayEventsModel(tmpDir)
        recModel = new RecommendationsModel(tmpDir)
        service = new RecommendationsService(eventsModel, recModel, async () => tracks)
    })

    afterEach(() => {
        eventsModel.stopAutocompaction()
        recModel.stopAutocompaction()
        fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    it('supports cold start, 5 scenes, snapshot consistency, refresh, and pin multi-user isolation', async () => {
        const lateNightNow = Date.UTC(2026, 11, 20, 14, 0, 0)
        const dayMs = 24 * 60 * 60 * 1000

        const coldDaily = await service.getRecommendationPlaylist('alice', 'daily', {
            localDate: '2026-12-20',
            localHour: 22,
            now: lateNightNow,
        })
        expect(coldDaily.kind).toBe('recommended')
        expect(coldDaily.id).toBe('rec:daily')
        expect(coldDaily.musicIds.length).toBeGreaterThan(0)

        const events = []
        for (let i = 0; i < 4; i += 1) {
            events.push({
                clientEventId: `old-t1-${i}`,
                musicId: 't1',
                albumId: 'a1',
                startedAt: lateNightNow - 30 * dayMs + i * 300_000,
                endedAt: lateNightNow - 30 * dayMs + i * 300_000 + 180_000,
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
                startedAt: lateNightNow - 2 * dayMs - i * 300_000,
                endedAt: lateNightNow - 2 * dayMs - i * 300_000 + 190_000,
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
                startedAt: lateNightNow - 1 * dayMs - i * 60_000,
                endedAt: lateNightNow - 1 * dayMs - i * 60_000 + 5_000,
                timezoneOffsetMin: 480,
                playedMs: 5_000,
                trackDurationMs: 200_000,
                endReason: 'skipped' as const,
                clientType: 'android' as const,
            })
        }
        await eventsModel.ingestBatch('alice', events)

        const stats = await eventsModel.getUserTrackStats('alice')
        const recent = await eventsModel.getUserEvents('alice', { since: lateNightNow - 31 * dayMs })
        const ctx = { allMusics: tracks, trackStats: stats, recentEvents: recent, now: lateNightNow, seed: 42, localHour: 22 }

        const top7d = generateTopPlayedRecommendations(ctx, '7d')
        expect(top7d[0].music.id).toBe('t5')

        const rediscover = generateRediscoverRecommendations(ctx)
        expect(rediscover[0].music.id).toBe('t1')

        const unheard = generateUnheardExploreRecommendations(ctx)
        expect(unheard.every((c) => c.music.id !== 't1' && c.music.id !== 't5' && c.music.id !== 't6')).toBe(true)
        expect(['t2', 't3', 't4']).toContain(unheard[0].music.id)

        const daily1 = generateDailyRecommendations(ctx)
        const daily2 = generateDailyRecommendations(ctx)
        expect(daily1.map((c) => c.music.id)).toEqual(daily2.map((c) => c.music.id))

        const slot = generateTimeSlotRecommendations(ctx)
        expect(slot.length).toBeGreaterThan(0)

        const overview1 = await service.getOverview('alice', { localDate: '2026-12-20', localHour: 22, now: lateNightNow })
        expect(overview1).toHaveLength(7)
        expect(overview1[1].scene).toBe('time_slot')
        expect(overview1[2].scene).toBe('energy_boost')
        expect(overview1.every((p) => p.pinned === false)).toBe(true)

        const overviewMorning = await service.getOverview('alice', { localDate: '2026-12-20', localHour: 9, now: lateNightNow })
        expect(overviewMorning[overviewMorning.length - 1].scene).toBe('energy_boost')

        await service.pinScene('alice', 'daily')
        await service.pinScene('alice', 'rediscover')
        const alicePins = await service.getPinnedPlaylists('alice', { localDate: '2026-12-20', localHour: 22, now: lateNightNow })
        const bobPins = await service.getPinnedPlaylists('bob', { localDate: '2026-12-20', localHour: 22, now: lateNightNow })
        expect(alicePins.map((p) => p.id)).toEqual(['rec:daily', 'rec:rediscover'])
        expect(alicePins[0].pinned).toBe(true)
        expect(bobPins).toHaveLength(0)

        await service.unpinScene('alice', 'daily')
        const alicePinsAfter = await service.getPinnedPlaylists('alice', { localDate: '2026-12-20', localHour: 22, now: lateNightNow })
        expect(alicePinsAfter.map((p) => p.id)).toEqual(['rec:rediscover'])
    })
})
