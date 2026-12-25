import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { PlayEventsModel } from '../../src/model/playEventsModel'

describe('PlayEventsModel integration', () => {
    let tmpDir: string
    let model: PlayEventsModel

    beforeEach(() => {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-analytics-test-'))
        model = new PlayEventsModel(tmpDir)
    })

    afterEach(() => {
        model.stopAutocompaction()
        fs.rmSync(tmpDir, { recursive: true, force: true })
    })

    it('deduplicates batches idempotently, isolates users, rebuilds stats on delete, and prevents context pollution', async () => {
        const utcTs = Date.UTC(2026, 11, 20, 15, 30, 0) // 2026-12-20 15:30 UTC -> 23:30 UTC+8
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
        expect(r1.acceptedIds).toEqual(['evt-dup-1'])
        expect(r1.duplicateIds).toEqual(['evt-dup-1'])

        const r2 = await model.ingestBatch('alice', [baseEvent])
        expect(r2.acceptedIds).toEqual([])
        expect(r2.duplicateIds).toEqual(['evt-dup-1'])

        const rBob = await model.ingestBatch('bob', [
            { ...baseEvent, clientEventId: 'evt-bob-1', musicId: 'song-b' },
        ])
        expect(rBob.acceptedIds).toEqual(['evt-bob-1'])

        const aliceList = await model.listEvents('alice', { hydrate: false })
        const bobList = await model.listEvents('bob', { hydrate: false })
        expect(aliceList.total).toBe(1)
        expect(aliceList.list[0].musicId).toBe('song-a')
        expect(bobList.total).toBe(1)
        expect(bobList.list[0].musicId).toBe('song-b')

        const aliceStats = await model.getUserTrackStats('alice')
        expect(aliceStats).toHaveLength(1)
        expect(aliceStats[0].totalPlayCount).toBe(1)
        expect(aliceStats[0].totalPlayedMs).toBe(120_000)
        expect(aliceStats[0].completeCount).toBe(1)
        expect(aliceStats[0].hourBuckets[23]).toBe(1)

        // Bob cannot delete Alice's event
        const crossDelete = await model.deleteEvent('bob', aliceList.list[0].id)
        expect(crossDelete).toBe(false)

        // Alice deletes her own event -> stats cleanly removed
        const selfDelete = await model.deleteEvent('alice', aliceList.list[0].id)
        expect(selfDelete).toBe(true)
        const afterStats = await model.getUserTrackStats('alice')
        expect(afterStats).toHaveLength(0)

        // Non-normal context (rec:energy_boost) at 03:30 UTC+8 must NOT pollute hourBuckets[3]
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
        expect(energyStat).toBeTruthy()
        expect(energyStat!.totalPlayCount).toBe(1)
        expect(energyStat!.hourBuckets[3]).toBe(0)
        expect(calmStat).toBeTruthy()
        expect(calmStat!.totalPlayCount).toBe(1)
        expect(calmStat!.hourBuckets[3]).toBe(1)
    })
})
