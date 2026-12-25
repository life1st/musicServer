import { describe, it, expect, vi, afterEach } from 'vitest'
import {
    colorStr2rgbaArr,
    genColorStrByColors,
    genColorStrByrgbaArr,
} from '../../src/static/utils/color'

describe('static color utils', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    describe('colorStr2rgbaArr', () => {
        it('parses rgb and rgba strings with optional whitespace', () => {
            expect(colorStr2rgbaArr('rgb(10, 20, 30)')).toEqual([10, 20, 30])
            expect(colorStr2rgbaArr('rgba(255, 128, 0, 0.5)')).toEqual([255, 128, 0, 0.5])
            expect(colorStr2rgbaArr('rgb(0,0,0)')).toEqual([0, 0, 0])
        })

        it('returns null for empty, malformed, or wrong-length inputs', () => {
            const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
            expect(colorStr2rgbaArr('')).toBeNull()
            expect(colorStr2rgbaArr(null as unknown as string)).toBeNull()
            expect(colorStr2rgbaArr('#ff0000')).toBeNull()
            expect(colorStr2rgbaArr('rgb(1, 2)')).toBeNull()
            expect(colorStr2rgbaArr('rgba(1, 2, 3)')).toBeNull()
            expect(colorStr2rgbaArr('rgb(1, NaN, 3)')).toBeNull()
            expect(errSpy).toHaveBeenCalled()
        })
    })

    describe('genColorStrByrgbaArr', () => {
        it('formats 3-element arrays as rgb() and 4-element arrays as rgba()', () => {
            expect(genColorStrByrgbaArr([12, 34, 56])).toBe('rgb(12,34,56)')
            expect(genColorStrByrgbaArr([12, 34, 56, 0.75])).toBe('rgba(12,34,56,0.75)')
        })

        it('returns null for invalid lengths', () => {
            const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
            expect(genColorStrByrgbaArr([])).toBeNull()
            expect(genColorStrByrgbaArr([1, 2])).toBeNull()
            expect(genColorStrByrgbaArr([1, 2, 3, 4, 5])).toBeNull()
            expect(errSpy).toHaveBeenCalledTimes(3)
        })
    })

    describe('genColorStrByColors', () => {
        it('adds delta offsets and clamps RGB to [0, 255] and alpha to [0, 1]', () => {
            expect(genColorStrByColors([200, 10, 100], [100, -50, 20])).toBe('rgb(255,0,120)')
            expect(genColorStrByColors([100, 100, 100, 0.8], [10.4, -10.4, 0, 0.5])).toBe('rgba(110,90,100,1)')
            expect(genColorStrByColors([10, 20, 30, 0.2], [0, 0, 0, -0.5])).toBe('rgba(10,20,30,0)')
        })

        it('handles missing alpha offset and invalid base colors', () => {
            expect(genColorStrByColors([10, 20, 30, 0.556], [5, 5, 5])).toBe('rgba(15,25,35,0.56)')
            expect(genColorStrByColors(null, [1, 2, 3])).toBe('')
            expect(genColorStrByColors([1, 2], [1, 2, 3])).toBe('')
        })
    })
})
