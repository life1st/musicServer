import { describe, it, expect } from 'vitest'
import type { SemanticTrackItem } from '../../src/static/API/semanticsApi'
import {
    DEFAULT_TAB,
    parsePageParam,
    parseTabParam,
    buildDraftFromItem,
    toggleMultiValue,
} from '../../src/static/Pages/SemanticsMaintenance/helpers'

describe('SemanticsMaintenance helpers', () => {
    it('parseTabParam validates allowed tabs and defaults safely', () => {
        expect(parseTabParam('missing')).toBe('missing')
        expect(parseTabParam('untagged')).toBe('untagged')
        expect(parseTabParam('low_confidence')).toBe('low_confidence')
        expect(parseTabParam('stale')).toBe('stale')
        expect(parseTabParam('manual')).toBe('manual')
        expect(parseTabParam('all')).toBe('all')
        expect(parseTabParam('invalid')).toBe(DEFAULT_TAB)
        expect(parseTabParam(null)).toBe(DEFAULT_TAB)
        expect(parseTabParam('')).toBe(DEFAULT_TAB)
    })

    it('parsePageParam parses positive integers and defaults to 1', () => {
        expect(parsePageParam('3')).toBe(3)
        expect(parsePageParam('1')).toBe(1)
        expect(parsePageParam('0')).toBe(1)
        expect(parsePageParam('-5')).toBe(1)
        expect(parsePageParam('abc')).toBe(1)
        expect(parsePageParam(null)).toBe(1)
        expect(parsePageParam('')).toBe(1)
    })

    it('buildDraftFromItem populates defaults when semantics is absent', () => {
        const item = {
            music: { id: 'm1', title: 'Song' },
            semantics: null,
        } as unknown as SemanticTrackItem

        expect(buildDraftFromItem(item)).toEqual({
            primaryGenre: 'pop',
            subGenres: [],
            moods: ['chill'],
            scenes: ['relax'],
            energy: 3,
            valence: 3,
            tempo: 3,
            language: 'zh',
            vocalType: 'male',
            era: '2010s',
        })
    })

    it('buildDraftFromItem clones existing semantics arrays without sharing references', () => {
        const subGenres = ['indie_pop', 'dream_pop']
        const moods = ['melancholic', 'warm']
        const scenes = ['night', 'commute']
        const item = {
            music: { id: 'm2', title: 'Song 2' },
            semantics: {
                primaryGenre: 'indie',
                subGenres,
                moods,
                scenes,
                energy: 2,
                valence: 4,
                tempo: 1,
                language: 'en',
                vocalType: 'female',
                era: '2020s',
            },
        } as unknown as SemanticTrackItem

        const draft = buildDraftFromItem(item)
        expect(draft).toEqual({
            primaryGenre: 'indie',
            subGenres,
            moods,
            scenes,
            energy: 2,
            valence: 4,
            tempo: 1,
            language: 'en',
            vocalType: 'female',
            era: '2020s',
        })
        expect(draft.subGenres).not.toBe(subGenres)
        expect(draft.moods).not.toBe(moods)
        expect(draft.scenes).not.toBe(scenes)
    })

    it('toggleMultiValue toggles off existing values, appends new ones, and drops oldest past max', () => {
        expect(toggleMultiValue(['a', 'b'], 'a', 3)).toEqual(['b'])
        expect(toggleMultiValue(['a', 'b'], 'c', 3)).toEqual(['a', 'b', 'c'])
        expect(toggleMultiValue(['a', 'b', 'c'], 'd', 3)).toEqual(['b', 'c', 'd'])
        expect(toggleMultiValue([], 'x', 2)).toEqual(['x'])
    })
})
