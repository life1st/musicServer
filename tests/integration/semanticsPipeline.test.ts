import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, it, expect } from 'vitest'
import type { Music } from '../../src/types/Music'
import { PlayEventsModel } from '../../src/model/playEventsModel'
import { RecommendationsModel } from '../../src/model/recommendationsModel'
import { TrackSemanticsModel } from '../../src/model/trackSemanticsModel'
import { RecommendationsService } from '../../src/controller/recommendations'
import { SemanticsTaggerService } from '../../src/controller/semanticsTagger'
import { SEMANTIC_SCHEMA_VERSION, type TrackSemanticsRecord } from '../../src/types/semantics'
import { computeTrackMetaHash } from '../../src/utils/semantics'

function makeTrack(
    id: string,
    title: string,
    artist: string,
    album: string,
    genre = 'Pop',
    year = '2004',
): Music {
    return {
        id,
        path: `/music/${id}.mp3`,
        title,
        artist,
        album,
        albumId: `alb_${album}`,
        genre,
        year,
        size: 1024,
        extraInfo: {},
    }
}

describe('semantics pipeline integration', () => {
    it('persists TrackSemanticsModel in NeDB, computes coverage, and protects manual entries', async () => {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-sem-test-'))
        const model1 = new TrackSemanticsModel(tmpDir)
        try {
            const tracks = [
                makeTrack('m1', '七里香', '周杰伦', '七里香', 'Pop', '2004'),
                makeTrack('m2', '晴天', '周杰伦', '叶惠美', 'Pop', '2003'),
                makeTrack('m3', '夜曲', '周杰伦', '十一月的萧邦', 'Pop', '2005'),
                makeTrack('m4', '搁浅', '周杰伦', '七里香', 'Pop', '2004'),
            ]
            const now = Date.now()
            const rec1: TrackSemanticsRecord = {
                musicId: 'm1',
                metaHash: computeTrackMetaHash(tracks[0]),
                schemaVersion: SEMANTIC_SCHEMA_VERSION,
                model: 'test-model',
                source: 'llm',
                taggedAt: now,
                updatedAt: now,
                primaryGenre: 'pop',
                subGenres: ['mandopop_ballad'],
                moods: ['romantic', 'nostalgic'],
                scenes: ['commute'],
                energy: 3,
                valence: 4,
                tempo: 3,
                language: 'zh',
                vocalType: 'male',
                era: '2000s',
                confidence: 0.95,
            }
            const rec2Stale: TrackSemanticsRecord = {
                ...rec1,
                musicId: 'm2',
                metaHash: 'outdated_hash_00',
                confidence: 0.4,
            }
            const rec4LowConf: TrackSemanticsRecord = {
                ...rec1,
                musicId: 'm4',
                metaHash: computeTrackMetaHash(tracks[3]),
                confidence: 0.4,
            }

            await model1.bulkUpsert([rec1, rec2Stale, rec4LowConf])
            const stats = await model1.getCoverageStats(tracks)
            expect(stats.totalTracks).toBe(4)
            expect(stats.taggedTracks).toBe(3)
            expect(stats.upToDateTracks).toBe(2)
            expect(stats.staleTracks).toBe(1)
            expect(stats.untaggedTracks).toBe(1)
            expect(stats.lowConfidenceTracks).toBe(1)
            expect(stats.primaryGenreCounts.pop).toBe(3)

            const model2 = new TrackSemanticsModel(tmpDir)
            try {
                const loaded = await model2.getByMusicId('m1')
                expect(loaded).toBeTruthy()
                expect(loaded!.primaryGenre).toBe('pop')
                expect(loaded!.confidence).toBe(0.95)
                const removed = await model2.removeByMusicIds(['m2'])
                expect(removed).toBe(1)
                expect(await model2.getByMusicId('m2')).toBeNull()

                await model2.upsert({
                    ...rec1,
                    musicId: 'm1',
                    primaryGenre: 'folk',
                    source: 'manual',
                    model: 'manual',
                    confidence: 1,
                })
                const protectedRes = await model2.bulkUpsert(
                    [{ ...rec1, musicId: 'm1', primaryGenre: 'electronic', source: 'llm' }],
                    { preserveManual: true },
                )
                expect(protectedRes.skippedManual).toBe(1)
                expect(protectedRes.upserted).toBe(0)
                const stillManual = await model2.getByMusicId('m1')
                expect(stillManual?.primaryGenre).toBe('folk')
                expect(stillManual?.source).toBe('manual')
            } finally {
                model2.stopAutocompaction()
            }
        } finally {
            model1.stopAutocompaction()
            fs.rmSync(tmpDir, { recursive: true, force: true })
        }
    })

    it('enhances recommendations, genre mix, radio next, and hidden gems with semantics', async () => {
        const p2Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-sem-p2-'))
        const p2Events = new PlayEventsModel(p2Dir)
        const p2Rec = new RecommendationsModel(p2Dir)
        const p2Sem = new TrackSemanticsModel(p2Dir)
        const emptySemDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-sem-empty-'))
        const emptySem = new TrackSemanticsModel(emptySemDir)
        try {
            const tracks = [
                makeTrack('r1', '为你唱首歌', '痛仰', '不要停止我的音乐', 'Pop', '2008'),
                makeTrack('r2', 'No Fear In My Heart', '朴树', '猎户星座', '', '2017'),
                makeTrack('b1', '搁浅', '周杰伦', '七里香', 'Pop', '2004'),
                makeTrack('b2', '旧伤口', '黄明志', '亚洲通话', '', '2019'),
                makeTrack('d1', '唯舞独尊', '蔡依林', '唯舞独尊', 'Pop', '2006'),
            ]
            const lateNightNow = Date.UTC(2026, 11, 22, 15, 0, 0)
            const baseRec = {
                schemaVersion: SEMANTIC_SCHEMA_VERSION,
                model: 'pilot',
                source: 'llm' as const,
                taggedAt: lateNightNow,
                updatedAt: lateNightNow,
            }
            await p2Sem.bulkUpsert([
                {
                    ...baseRec,
                    musicId: 'r1',
                    metaHash: computeTrackMetaHash(tracks[0]),
                    primaryGenre: 'rock',
                    subGenres: ['pop_rock', 'indie_rock'],
                    moods: ['uplifting', 'healing'],
                    scenes: ['driving'],
                    energy: 3,
                    valence: 4,
                    tempo: 3,
                    language: 'zh',
                    vocalType: 'male',
                    era: '2000s',
                    confidence: 0.95,
                },
                {
                    ...baseRec,
                    musicId: 'r2',
                    metaHash: computeTrackMetaHash(tracks[1]),
                    primaryGenre: 'rock',
                    subGenres: ['indie_rock', 'pop_rock'],
                    moods: ['uplifting', 'healing'],
                    scenes: ['driving', 'commute'],
                    energy: 3,
                    valence: 4,
                    tempo: 3,
                    language: 'zh',
                    vocalType: 'male',
                    era: '2010s',
                    confidence: 0.9,
                },
                {
                    ...baseRec,
                    musicId: 'b1',
                    metaHash: computeTrackMetaHash(tracks[2]),
                    primaryGenre: 'pop',
                    subGenres: ['mandopop', 'mandopop_ballad'],
                    moods: ['melancholy', 'nostalgic'],
                    scenes: ['late_night', 'rainy_day'],
                    energy: 2,
                    valence: 1,
                    tempo: 2,
                    language: 'zh',
                    vocalType: 'male',
                    era: '2000s',
                    confidence: 0.98,
                },
                {
                    ...baseRec,
                    musicId: 'b2',
                    metaHash: computeTrackMetaHash(tracks[3]),
                    primaryGenre: 'pop',
                    subGenres: ['mandopop_ballad', 'mandopop'],
                    moods: ['melancholy', 'nostalgic'],
                    scenes: ['late_night', 'rainy_day'],
                    energy: 2,
                    valence: 2,
                    tempo: 2,
                    language: 'zh',
                    vocalType: 'male',
                    era: '2010s',
                    confidence: 0.85,
                },
                {
                    ...baseRec,
                    musicId: 'd1',
                    metaHash: computeTrackMetaHash(tracks[4]),
                    primaryGenre: 'pop',
                    subGenres: ['mandopop', 'dance_pop'],
                    moods: ['energetic', 'uplifting'],
                    scenes: ['workout', 'party'],
                    energy: 5,
                    valence: 4,
                    tempo: 4,
                    language: 'zh',
                    vocalType: 'female',
                    era: '2000s',
                    confidence: 0.95,
                },
            ])

            const lateNightBase = Date.UTC(2026, 11, 20, 15, 0, 0)
            const evts = Array.from({ length: 12 }, (_, idx) => ({
                clientEventId: `p2_evt_${idx}`,
                musicId: 'b1',
                startedAt: lateNightBase - idx * 24 * 3600_000,
                endedAt: lateNightBase - idx * 24 * 3600_000 + 200_000,
                timezoneOffsetMin: 480,
                playedMs: 200_000,
                trackDurationMs: 210_000,
                endReason: 'completed' as const,
                sourceType: 'home' as const,
                clientType: 'android' as const,
            }))
            await p2Events.ingestBatch('u1', evts)

            const service = new RecommendationsService(p2Events, p2Rec, async () => tracks, p2Sem)

            const lateNight = await service.getRecommendationPlaylist('u1', 'time_slot', {
                localDate: '2026-12-22',
                localHour: 23,
                now: lateNightNow,
                limit: 5,
            })
            expect(lateNight.musicIds).toContain('b2')
            expect(lateNight.musicIds).not.toContain('d1')

            const energyBoost = await service.getRecommendationPlaylist('u1', 'energy_boost', {
                localDate: '2026-12-22',
                localHour: 23,
                now: lateNightNow,
                limit: 5,
            })
            expect(energyBoost.id).toBe('rec:energy_boost')
            expect(energyBoost.name).toBe('能量充电')
            expect(energyBoost.musicIds).toContain('d1')
            expect(energyBoost.musicIds).not.toContain('b1')
            expect(energyBoost.musicIds).not.toContain('b2')

            await p2Events.ingestBatch(
                'u1',
                Array.from({ length: 15 }, (_, idx) => ({
                    clientEventId: `p2_eb_${idx}`,
                    musicId: 'd1',
                    startedAt: lateNightBase + (idx + 1) * 300_000,
                    endedAt: lateNightBase + (idx + 1) * 300_000 + 180_000,
                    timezoneOffsetMin: 480,
                    playedMs: 180_000,
                    trackDurationMs: 200_000,
                    endReason: 'completed' as const,
                    sourceType: 'recommendation' as const,
                    sourceId: 'rec:energy_boost',
                    clientType: 'android' as const,
                })),
            )
            const lateNightAfterBoost = await service.getRecommendationPlaylist('u1', 'time_slot', {
                localDate: '2026-12-22',
                localHour: 23,
                now: lateNightNow,
                refresh: true,
                limit: 5,
            })
            expect(lateNightAfterBoost.musicIds).not.toContain('d1')

            const genres = await service.getAvailableGenres('u1')
            const rockGenre = genres.find((g) => g.genre === 'rock')
            expect(rockGenre?.trackCount).toBe(2)

            const rockMix = await service.getGenreMixPlaylist('u1', 'rock', {
                localDate: '2026-12-22',
                now: lateNightNow,
            })
            expect(rockMix.id).toBe('rec:genre:rock')
            expect(rockMix.name).toBe('摇滚精选')
            expect(rockMix.musicIds).toHaveLength(2)
            expect(rockMix.musicIds).toContain('r1')
            expect(rockMix.musicIds).toContain('r2')

            const radioFromBallad = await service.getRadioNext('u1', {
                seedMusicIds: ['b1'],
                recentSkippedIds: ['d1'],
                excludeIds: ['b1'],
                limit: 2,
                explorationRate: 0,
                now: lateNightNow,
            })
            expect(radioFromBallad.songs.length).toBeGreaterThanOrEqual(1)
            expect(radioFromBallad.songs[0].id).toBe('b2')
            expect(radioFromBallad.songs.some((s) => s.id === 'b1' || s.id === 'd1')).toBe(false)
            expect(radioFromBallad.songReasons.b2).toBeTruthy()

            const radioFromRock = await service.getRadioNext('u1', {
                seedMusicIds: ['r1'],
                excludeIds: ['r1'],
                limit: 2,
                explorationRate: 0,
                now: lateNightNow,
            })
            expect(radioFromRock.songs[0].id).toBe('r2')

            const fallbackSvc = new RecommendationsService(p2Events, p2Rec, async () => tracks, emptySem)
            const radioFallback = await fallbackSvc.getRadioNext('u1', {
                seedMusicIds: ['b1'],
                excludeIds: ['b1', 'b2'],
                limit: 2,
                now: lateNightNow,
            })
            expect(radioFallback.songs).toHaveLength(2)
            expect(radioFallback.songs.some((s) => s.id === 'b1' || s.id === 'b2')).toBe(false)

            const hiddenGems = await service.getRecommendationPlaylist('u1', 'hidden_gems', {
                localDate: '2026-12-22',
                now: lateNightNow,
                limit: 4,
            })
            expect(hiddenGems.id).toBe('rec:hidden_gems')
            expect(hiddenGems.name).toBe('曲库遗珠')
            expect(hiddenGems.musicIds).toHaveLength(4)
            expect(hiddenGems.musicIds).not.toContain('b1')
        } finally {
            emptySem.stopAutocompaction()
            p2Events.stopAutocompaction()
            p2Rec.stopAutocompaction()
            p2Sem.stopAutocompaction()
            fs.rmSync(emptySemDir, { recursive: true, force: true })
            fs.rmSync(p2Dir, { recursive: true, force: true })
        }
    })

    it('runs server-side SemanticsTaggerService manual job respecting scope and manual locks', async () => {
        const jobDir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-sem-job-'))
        const jobSem = new TrackSemanticsModel(jobDir)
        try {
            const jobTracks = [
                makeTrack('j_untagged', '新歌', '歌手A', '新专辑', 'Pop', '2025'),
                makeTrack('j_stale', '旧歌改名', '歌手A', '旧专辑', 'Pop', '2010'),
                makeTrack('j_low', 'Intro', '歌手A', '旧专辑', 'Pop', '2010'),
                makeTrack('j_manual', '锁定曲目', '歌手A', '旧专辑', 'Pop', '2010'),
            ]
            const now = Date.now()
            const base = {
                schemaVersion: SEMANTIC_SCHEMA_VERSION,
                model: 'old-model',
                taggedAt: now,
                updatedAt: now,
                primaryGenre: 'pop' as const,
                subGenres: ['mandopop' as const],
                moods: ['chill' as const],
                scenes: ['relax' as const],
                energy: 3,
                valence: 3,
                tempo: 3,
                language: 'zh' as const,
                vocalType: 'male' as const,
                era: '2010s' as const,
            }
            await jobSem.bulkUpsert([
                { ...base, musicId: 'j_stale', metaHash: 'outdated_hash_123', source: 'llm', confidence: 0.9 },
                { ...base, musicId: 'j_low', metaHash: computeTrackMetaHash(jobTracks[2]), source: 'llm', confidence: 0.35 },
                { ...base, musicId: 'j_manual', metaHash: 'outdated_manual', source: 'manual', model: 'manual', confidence: 1 },
            ])

            const unconfigured = new SemanticsTaggerService({
                getMusicList: async () => jobTracks,
                semanticsModel: jobSem,
                getEnv: () => ({ apiUrl: 'https://example.invalid/v1', apiKey: '', model: 'test-llm' }),
            })
            const missingKeyRes = await unconfigured.startJob()
            expect(missingKeyRes.started).toBe(false)
            expect(missingKeyRes.reason).toBe('missing_api_key')

            const seenIds: string[] = []
            const configured = new SemanticsTaggerService({
                getMusicList: async () => jobTracks,
                semanticsModel: jobSem,
                getEnv: () => ({ apiUrl: 'https://example.invalid/v1', apiKey: 'sk-test', model: 'test-llm' }),
                llmFetcher: async ({ batch }) => {
                    return batch.tracks.map((t) => {
                        seenIds.push(t.musicId)
                        return {
                            musicId: t.musicId,
                            primaryGenre: 'rock',
                            subGenres: ['pop_rock'],
                            moods: ['energetic', 'uplifting', 'chill'],
                            scenes: ['driving', 'commute', 'party'],
                            energy: 4,
                            valence: 4,
                            tempo: 4,
                            language: 'zh',
                            vocalType: 'male',
                            era: '2020s',
                            confidence: 0.92,
                        }
                    })
                },
            })

            const startRes = await configured.startJob({ scope: 'untagged_stale', batchSize: 10 })
            expect(startRes.started).toBe(true)
            await configured.waitForIdle()
            const finalStatus = configured.getStatus()
            expect(finalStatus.phase).toBe('completed')
            expect(finalStatus.upserted).toBe(2)
            expect(seenIds.sort()).toEqual(['j_stale', 'j_untagged'])
            const taggedNew = await jobSem.getByMusicId('j_untagged')
            expect(taggedNew?.primaryGenre).toBe('rock')
            expect(taggedNew?.moods).toHaveLength(2)
            expect(taggedNew?.scenes).toHaveLength(2)
            const keptManual = await jobSem.getByMusicId('j_manual')
            expect(keptManual?.source).toBe('manual')
            expect(keptManual?.primaryGenre).toBe('pop')
        } finally {
            jobSem.stopAutocompaction()
            fs.rmSync(jobDir, { recursive: true, force: true })
        }
    })
})
