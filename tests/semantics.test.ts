import assert from 'assert'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type { Music } from '../src/types/Music'
import { PlayEventsModel } from '../src/model/playEventsModel'
import { RecommendationsModel } from '../src/model/recommendationsModel'
import { TrackSemanticsModel } from '../src/model/trackSemanticsModel'
import { RecommendationsService } from '../src/controller/recommendations'
import { SemanticsTaggerService } from '../src/controller/semanticsTagger'
import {
    SEMANTIC_SCHEMA_VERSION,
    type SemanticExportTrackInput,
    type TrackSemanticsCore,
    type TrackSemanticsRecord,
} from '../src/types/semantics'
import {
    buildAlbumGroupedBatches,
    buildTaggingSystemPrompt,
    buildTaggingUserPrompt,
    computeTrackMetaHash,
    computeTrackSemanticSimilarity,
    deriveEraFromYear,
    extractLyricSnippet,
    getTimeSlotSemanticFit,
    validateAndNormalizeSemantics,
} from '../src/utils/semantics'

function makeTrack(
    id: string,
    title: string,
    artist: string,
    album: string,
    genre = 'Pop',
    year = '2004'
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

async function run() {
    // 1. Meta hash determinism & mutation sensitivity
    const t1 = makeTrack('m1', '七里香', '周杰伦', '七里香', 'Pop', '2004')
    const h1 = computeTrackMetaHash(t1)
    const h1Same = computeTrackMetaHash({ ...t1, title: ' 七里香 ', genre: 'pop' })
    const h1Changed = computeTrackMetaHash({ ...t1, year: '2005' })
    assert.strictEqual(h1.length, 16)
    assert.strictEqual(h1, h1Same)
    assert.notStrictEqual(h1, h1Changed)

    // 2. Era derivation
    assert.strictEqual(deriveEraFromYear('1975'), 'pre_1980')
    assert.strictEqual(deriveEraFromYear('1998-05'), '1990s')
    assert.strictEqual(deriveEraFromYear('2004'), '2000s')
    assert.strictEqual(deriveEraFromYear('2023'), '2020s')
    assert.strictEqual(deriveEraFromYear(''), 'unknown')

    // 3. Lyric snippet extraction
    const rawLrc = [
        '[ti:七里香]',
        '[ar:周杰伦]',
        '[00:01.00]作词：方文山',
        '[00:02.00]作曲：周杰伦',
        '[00:25.10]窗外的麻雀 在电线杆上多嘴',
        '[00:31.20]你说这一句 很有夏天的感觉',
        '[00:38.00]手中的铅笔 在纸上来来回回',
        '[00:44.50]我用几行字形容你是我的谁',
        '[00:51.00]秋刀鱼的滋味 猫跟你都想了解',
    ].join('\n')
    const snippet = extractLyricSnippet(rawLrc, 4, 160)
    assert.ok(!snippet.includes('作词'))
    assert.ok(snippet.includes('窗外的麻雀'))
    assert.ok(!snippet.includes('秋刀鱼的滋味'))

    // 4. Validation & normalization (aliases, clamping, dedup, rejection)
    const validRes = validateAndNormalizeSemantics(
        {
            primaryGenre: 'R&B',
            subGenres: ['C-Pop', 'mandopop_ballad', 'mandopop', 'made_up_subgenre', 'city-pop'],
            moods: ['romantic', 'nostalgic', 'chill'],
            scenes: ['late_night', 'rainy_day', 'unknown_scene'],
            energy: 9,
            valence: 0,
            tempo: 2.6,
            language: 'Mandarin',
            vocalType: 'male',
            confidence: 1.4,
        },
        '2004'
    )
    assert.strictEqual(validRes.ok, true)
    assert.ok(validRes.value)
    assert.strictEqual(validRes.value.primaryGenre, 'rnb')
    assert.deepStrictEqual(validRes.value.subGenres, ['mandopop', 'mandopop_ballad', 'city_pop'])
    assert.deepStrictEqual(validRes.value.moods, ['romantic', 'nostalgic'])
    assert.deepStrictEqual(validRes.value.scenes, ['late_night', 'rainy_day'])
    assert.strictEqual(validRes.value.energy, 5)
    assert.strictEqual(validRes.value.valence, 1)
    assert.strictEqual(validRes.value.tempo, 3)
    assert.strictEqual(validRes.value.language, 'zh')
    assert.strictEqual(validRes.value.era, '2000s')
    assert.strictEqual(validRes.value.confidence, 1)
    assert.ok(validRes.warnings.length >= 2)

    const invalidRes = validateAndNormalizeSemantics({ primaryGenre: 'totally_invalid_genre' })
    assert.strictEqual(invalidRes.ok, false)
    assert.ok(invalidRes.errors.length > 0)

    // 4b. Country taxonomy & calibrated similarity (energy-gap penalty)
    const countryRes = validateAndNormalizeSemantics({
        primaryGenre: 'country',
        subGenres: ['Country Pop'],
        moods: ['romantic'],
        scenes: ['driving'],
        energy: 3,
        valence: 4,
        tempo: 3,
        language: 'en',
        vocalType: 'female',
        confidence: 0.9,
    })
    assert.strictEqual(countryRes.ok, true)
    assert.strictEqual(countryRes.value?.primaryGenre, 'country')
    assert.deepStrictEqual(countryRes.value?.subGenres, ['country_pop'])

    const dancePopE5: TrackSemanticsCore = {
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
    }
    const kpopDanceE4: TrackSemanticsCore = {
        primaryGenre: 'pop',
        subGenres: ['k_pop', 'dance_pop'],
        moods: ['energetic', 'uplifting'],
        scenes: ['party', 'driving'],
        energy: 4,
        valence: 5,
        tempo: 4,
        language: 'ko',
        vocalType: 'group',
        era: '2010s',
        confidence: 0.92,
    }
    const slowMandopopE2: TrackSemanticsCore = {
        primaryGenre: 'pop',
        subGenres: ['mandopop'],
        moods: ['nostalgic', 'romantic'],
        scenes: ['relax', 'late_night'],
        energy: 2,
        valence: 3,
        tempo: 2,
        language: 'zh',
        vocalType: 'female',
        era: '1980s',
        confidence: 0.7,
    }
    const simDanceToKpop = computeTrackSemanticSimilarity(dancePopE5, kpopDanceE4)
    const simDanceToSlow = computeTrackSemanticSimilarity(dancePopE5, slowMandopopE2)
    assert.ok(
        simDanceToKpop > simDanceToSlow + 0.2,
        `expected dance->kpop (${simDanceToKpop}) >> dance->slow (${simDanceToSlow})`
    )
    assert.ok(getTimeSlotSemanticFit(slowMandopopE2, 'late_night') > 0.5)
    assert.ok(getTimeSlotSemanticFit(dancePopE5, 'late_night') < -0.5)

    // 5. Album-grouped batching
    const exportInputs: SemanticExportTrackInput[] = [
        ...Array.from({ length: 4 }, (_, i) => ({
            musicId: `a_${i}`,
            title: `Song A${i}`,
            artist: 'Artist A',
            album: 'Album A',
            metaHash: `ha_${i}`,
        })),
        ...Array.from({ length: 3 }, (_, i) => ({
            musicId: `b_${i}`,
            title: `Song B${i}`,
            artist: 'Artist B',
            album: 'Album B',
            metaHash: `hb_${i}`,
        })),
        ...Array.from({ length: 7 }, (_, i) => ({
            musicId: `c_${i}`,
            title: `Song C${i}`,
            artist: 'Artist C',
            album: 'Big Album C',
            metaHash: `hc_${i}`,
        })),
    ]
    const batches = buildAlbumGroupedBatches(exportInputs, 5)
    // Album A (4) -> batch 1, Album B (3) -> batch 2 (4+3>5 so separate), Big Album C (7) -> split 5 + 2
    assert.strictEqual(batches.length, 4)
    assert.strictEqual(batches.reduce((s, b) => s + b.tracks.length, 0), 14)

    const sysPrompt = buildTaggingSystemPrompt()
    const userPrompt = buildTaggingUserPrompt(batches[0])
    assert.ok(sysPrompt.includes('primaryGenre'))
    assert.ok(userPrompt.includes('batch_0001'))

    // 6. TrackSemanticsModel NeDB persistence + in-memory cache + coverage stats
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
        assert.strictEqual(stats.totalTracks, 4)
        assert.strictEqual(stats.taggedTracks, 3)
        assert.strictEqual(stats.upToDateTracks, 2)
        // m2 is both stale and <0.5 confidence: classified exclusively as stale (no double-count)
        assert.strictEqual(stats.staleTracks, 1)
        assert.strictEqual(stats.untaggedTracks, 1)
        assert.strictEqual(stats.lowConfidenceTracks, 1)
        assert.strictEqual(stats.primaryGenreCounts.pop, 3)

        // Verify persistence across new model instance
        const model2 = new TrackSemanticsModel(tmpDir)
        try {
            const loaded = await model2.getByMusicId('m1')
            assert.ok(loaded)
            assert.strictEqual(loaded.primaryGenre, 'pop')
            assert.strictEqual(loaded.confidence, 0.95)
            const removed = await model2.removeByMusicIds(['m2'])
            assert.strictEqual(removed, 1)
            assert.strictEqual(await model2.getByMusicId('m2'), null)

            // Phase 4: preserveManual overwrite protection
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
                { preserveManual: true }
            )
            assert.strictEqual(protectedRes.skippedManual, 1)
            assert.strictEqual(protectedRes.upserted, 0)
            const stillManual = await model2.getByMusicId('m1')
            assert.strictEqual(stillManual?.primaryGenre, 'folk')
            assert.strictEqual(stillManual?.source, 'manual')
        } finally {
            model2.stopAutocompaction()
        }
    } finally {
        model1.stopAutocompaction()
        fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    // 7. Phase 2 integration: semantic-enhanced RecommendationsService & genre mix
    const p2Dir = fs.mkdtempSync(path.join(os.tmpdir(), 'music-sem-p2-'))
    const p2Events = new PlayEventsModel(p2Dir)
    const p2Rec = new RecommendationsModel(p2Dir)
    const p2Sem = new TrackSemanticsModel(p2Dir)
    try {
        const tracks = [
            makeTrack('r1', '为你唱首歌', '痛仰', '不要停止我的音乐', 'Pop', '2008'),
            makeTrack('r2', 'No Fear In My Heart', '朴树', '猎户星座', '', '2017'),
            makeTrack('b1', '搁浅', '周杰伦', '七里香', 'Pop', '2004'),
            makeTrack('b2', '旧伤口', '黄明志', '亚洲通话', '', '2019'),
            makeTrack('d1', '唯舞独尊', '蔡依林', '唯舞独尊', 'Pop', '2006'),
        ]
        const now = Date.UTC(2026, 11, 22, 15, 0, 0) // 23:00 UTC+8 (late_night)
        const baseRec = {
            schemaVersion: SEMANTIC_SCHEMA_VERSION,
            model: 'pilot',
            source: 'llm' as const,
            taggedAt: now,
            updatedAt: now,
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

        // User plays b1 (late-night ballad) 12 times at 23:00
        const evts = Array.from({ length: 12 }, (_, idx) => ({
            clientEventId: `p2_evt_${idx}`,
            musicId: 'b1',
            startedAt: now - (idx + 2) * 3600_000,
            endedAt: now - (idx + 2) * 3600_000 + 200_000,
            timezoneOffsetMin: 480,
            playedMs: 200_000,
            trackDurationMs: 210_000,
            endReason: 'completed' as const,
            sourceType: 'home' as const,
            clientType: 'android' as const,
        }))
        // Ensure localHour is 23 for all events
        const lateNightBase = Date.UTC(2026, 11, 20, 15, 0, 0)
        for (let i = 0; i < evts.length; i += 1) {
            evts[i].startedAt = lateNightBase - i * 24 * 3600_000
            evts[i].endedAt = evts[i].startedAt + 200_000
        }
        await p2Events.ingestBatch('u1', evts)

        const service = new RecommendationsService(p2Events, p2Rec, async () => tracks, p2Sem)

        // Late-night time_slot should expand to cross-artist ballad b2, NOT E5 dance track d1
        const lateNight = await service.getRecommendationPlaylist('u1', 'time_slot', {
            localDate: '2026-12-22',
            localHour: 23,
            now,
            limit: 5,
        })
        assert.ok(lateNight.musicIds.includes('b2'), 'expected cross-artist late-night ballad b2')
        assert.ok(!lateNight.musicIds.includes('d1'), 'expected E5 dance track d1 excluded from late_night')

        // Energy boost should prioritize E5 dance / driving rock tracks and exclude E2 ballads b1/b2
        const energyBoost = await service.getRecommendationPlaylist('u1', 'energy_boost', {
            localDate: '2026-12-22',
            localHour: 23,
            now,
            limit: 5,
        })
        assert.strictEqual(energyBoost.id, 'rec:energy_boost')
        assert.strictEqual(energyBoost.name, '能量充电')
        assert.ok(energyBoost.musicIds.includes('d1'), 'expected E5 track d1 in energy_boost')
        assert.ok(!energyBoost.musicIds.includes('b1') && !energyBoost.musicIds.includes('b2'), 'expected calm ballads excluded from energy_boost')

        // Playing d1 15 times via rec:energy_boost at 23:00 must NOT pollute late_night time_slot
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
            }))
        )
        const lateNightAfterBoost = await service.getRecommendationPlaylist('u1', 'time_slot', {
            localDate: '2026-12-22',
            localHour: 23,
            now,
            refresh: true,
            limit: 5,
        })
        assert.ok(
            !lateNightAfterBoost.musicIds.includes('d1'),
            'expected energy_boost late-night plays not to pollute late_night time_slot'
        )

        // Available genres should reflect semantics (rock=2 even though r1 rawGenre was Pop & r2 was empty)
        const genres = await service.getAvailableGenres('u1')
        const rockGenre = genres.find((g) => g.genre === 'rock')
        assert.ok(rockGenre && rockGenre.trackCount === 2, `expected rock count 2, got ${JSON.stringify(rockGenre)}`)

        // Genre mix for rock should return only r1 & r2
        const rockMix = await service.getGenreMixPlaylist('u1', 'rock', {
            localDate: '2026-12-22',
            now,
        })
        assert.strictEqual(rockMix.id, 'rec:genre:rock')
        assert.strictEqual(rockMix.name, '摇滚精选')
        assert.strictEqual(rockMix.musicIds.length, 2)
        assert.ok(rockMix.musicIds.includes('r1') && rockMix.musicIds.includes('r2'))

        // 8. Phase 3 integration: getRadioNext infinite playlist engine
        // Seed with ballad b1, skip E5 dance d1 -> should pick ballad b2 first and never include b1 or d1
        const radioFromBallad = await service.getRadioNext('u1', {
            seedMusicIds: ['b1'],
            recentSkippedIds: ['d1'],
            excludeIds: ['b1'],
            limit: 2,
            explorationRate: 0,
            now,
        })
        assert.ok(radioFromBallad.songs.length >= 1)
        assert.strictEqual(radioFromBallad.songs[0].id, 'b2', `expected b2 first, got ${radioFromBallad.songs[0]?.id}`)
        assert.ok(!radioFromBallad.songs.some((s) => s.id === 'b1' || s.id === 'd1'))
        assert.ok(radioFromBallad.songReasons['b2'])

        // Seed with rock r1 -> should pick rock r2 first
        const radioFromRock = await service.getRadioNext('u1', {
            seedMusicIds: ['r1'],
            excludeIds: ['r1'],
            limit: 2,
            explorationRate: 0,
            now,
        })
        assert.strictEqual(radioFromRock.songs[0].id, 'r2', `expected r2 first, got ${radioFromRock.songs[0]?.id}`)

        // Fallback when no semantics exist at all
        const emptySem = new TrackSemanticsModel(fs.mkdtempSync(path.join(os.tmpdir(), 'music-sem-empty-')))
        try {
            const fallbackSvc = new RecommendationsService(p2Events, p2Rec, async () => tracks, emptySem)
            const radioFallback = await fallbackSvc.getRadioNext('u1', {
                seedMusicIds: ['b1'],
                excludeIds: ['b1', 'b2'],
                limit: 2,
                now,
            })
            assert.strictEqual(radioFallback.songs.length, 2)
            assert.ok(!radioFallback.songs.some((s) => s.id === 'b1' || s.id === 'b2'))
        } finally {
            emptySem.stopAutocompaction()
        }

        // 9. Hidden gems (曲库遗珠 / 盲盒漫游) prioritizes zero-play & untagged tracks over heavy-play b1
        const hiddenGems = await service.getRecommendationPlaylist('u1', 'hidden_gems', {
            localDate: '2026-12-22',
            now,
            limit: 4,
        })
        assert.strictEqual(hiddenGems.id, 'rec:hidden_gems')
        assert.strictEqual(hiddenGems.name, '曲库遗珠')
        assert.strictEqual(hiddenGems.musicIds.length, 4)
        assert.ok(!hiddenGems.musicIds.includes('b1'), 'heavy-play b1 should not displace 4 zero-play tracks in hidden_gems')
    } finally {
        p2Events.stopAutocompaction()
        p2Rec.stopAutocompaction()
        p2Sem.stopAutocompaction()
        fs.rmSync(p2Dir, { recursive: true, force: true })
    }

    // 10. Server-side SemanticsTaggerService (manual trigger job)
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
        assert.strictEqual(missingKeyRes.started, false)
        assert.strictEqual(missingKeyRes.reason, 'missing_api_key')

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
        assert.strictEqual(startRes.started, true)
        await configured.waitForIdle()
        const finalStatus = configured.getStatus()
        assert.strictEqual(finalStatus.phase, 'completed')
        assert.strictEqual(finalStatus.upserted, 2)
        // Only untagged + stale should be processed; low_confidence and manual are untouched
        assert.deepStrictEqual(seenIds.sort(), ['j_stale', 'j_untagged'])
        const taggedNew = await jobSem.getByMusicId('j_untagged')
        assert.strictEqual(taggedNew?.primaryGenre, 'rock')
        assert.strictEqual(taggedNew?.moods.length, 2)
        assert.strictEqual(taggedNew?.scenes.length, 2)
        const keptManual = await jobSem.getByMusicId('j_manual')
        assert.strictEqual(keptManual?.source, 'manual')
        assert.strictEqual(keptManual?.primaryGenre, 'pop')
    } finally {
        jobSem.stopAutocompaction()
        fs.rmSync(jobDir, { recursive: true, force: true })
    }

    console.log('semantics tests passed!')
}

run().catch((err) => {
    console.error(err)
    process.exit(1)
})
