import { describe, it, expect } from 'vitest'
import type { Music } from '../../src/types/Music'
import type { SemanticExportTrackInput, TrackSemanticsCore } from '../../src/types/semantics'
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
} from '../../src/utils/semantics'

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

describe('semantics pure utils', () => {
    it('computes deterministic meta hash sensitive to meaningful mutations', () => {
        const t1 = makeTrack('m1', '七里香', '周杰伦', '七里香', 'Pop', '2004')
        const h1 = computeTrackMetaHash(t1)
        const h1Same = computeTrackMetaHash({ ...t1, title: ' 七里香 ', genre: 'pop' })
        const h1Changed = computeTrackMetaHash({ ...t1, year: '2005' })
        expect(h1).toHaveLength(16)
        expect(h1).toBe(h1Same)
        expect(h1).not.toBe(h1Changed)
    })

    it('derives era buckets from year strings', () => {
        expect(deriveEraFromYear('1975')).toBe('pre_1980')
        expect(deriveEraFromYear('1998-05')).toBe('1990s')
        expect(deriveEraFromYear('2004')).toBe('2000s')
        expect(deriveEraFromYear('2023')).toBe('2020s')
        expect(deriveEraFromYear('')).toBe('unknown')
    })

    it('extracts lyric snippets skipping credit/metadata lines', () => {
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
        expect(snippet).not.toContain('作词')
        expect(snippet).toContain('窗外的麻雀')
        expect(snippet).not.toContain('秋刀鱼的滋味')
    })

    it('validates and normalizes semantics (aliases, clamping, dedup, rejection)', () => {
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
            '2004',
        )
        expect(validRes.ok).toBe(true)
        expect(validRes.value).toBeTruthy()
        expect(validRes.value!.primaryGenre).toBe('rnb')
        expect(validRes.value!.subGenres).toEqual(['mandopop', 'mandopop_ballad', 'city_pop'])
        expect(validRes.value!.moods).toEqual(['romantic', 'nostalgic'])
        expect(validRes.value!.scenes).toEqual(['late_night', 'rainy_day'])
        expect(validRes.value!.energy).toBe(5)
        expect(validRes.value!.valence).toBe(1)
        expect(validRes.value!.tempo).toBe(3)
        expect(validRes.value!.language).toBe('zh')
        expect(validRes.value!.era).toBe('2000s')
        expect(validRes.value!.confidence).toBe(1)
        expect(validRes.warnings.length).toBeGreaterThanOrEqual(2)

        const invalidRes = validateAndNormalizeSemantics({ primaryGenre: 'totally_invalid_genre' })
        expect(invalidRes.ok).toBe(false)
        expect(invalidRes.errors.length).toBeGreaterThan(0)
    })

    it('supports country taxonomy and calibrates similarity with energy-gap penalty', () => {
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
        expect(countryRes.ok).toBe(true)
        expect(countryRes.value?.primaryGenre).toBe('country')
        expect(countryRes.value?.subGenres).toEqual(['country_pop'])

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
        expect(simDanceToKpop).toBeGreaterThan(simDanceToSlow + 0.2)
        expect(getTimeSlotSemanticFit(slowMandopopE2, 'late_night')).toBeGreaterThan(0.5)
        expect(getTimeSlotSemanticFit(dancePopE5, 'late_night')).toBeLessThan(-0.5)
    })

    it('groups tagging batches by album and builds prompts', () => {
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
        expect(batches).toHaveLength(4)
        expect(batches.reduce((s, b) => s + b.tracks.length, 0)).toBe(14)

        const sysPrompt = buildTaggingSystemPrompt()
        const userPrompt = buildTaggingUserPrompt(batches[0])
        expect(sysPrompt).toContain('primaryGenre')
        expect(userPrompt).toContain('batch_0001')
    })
})
