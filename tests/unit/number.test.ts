import { describe, it, expect } from 'vitest'
import { clampFloat, clampInt } from '../../src/utils/number'

describe('number utils', () => {
    describe('clampInt', () => {
        it('clamps numeric values within [min, max] and rounds to nearest integer', () => {
            expect(clampInt(5, 1, 10, 3)).toBe(5)
            expect(clampInt(5.4, 1, 10, 3)).toBe(5)
            expect(clampInt(5.5, 1, 10, 3)).toBe(6)
            expect(clampInt(-5, 1, 10, 3)).toBe(1)
            expect(clampInt(99, 1, 10, 3)).toBe(10)
        })

        it('parses numeric strings and treats empty/whitespace strings as 0', () => {
            expect(clampInt('7', 1, 10, 3)).toBe(7)
            expect(clampInt('7.6', 1, 10, 3)).toBe(8)
            expect(clampInt('0', 1, 10, 3)).toBe(1)
            expect(clampInt('', 1, 10, 3)).toBe(1)
        })

        it('returns fallback for non-finite values', () => {
            expect(clampInt(NaN, 1, 10, 3)).toBe(3)
            expect(clampInt(Infinity, 1, 10, 3)).toBe(3)
            expect(clampInt(-Infinity, 1, 10, 3)).toBe(3)
            expect(clampInt('abc', 1, 10, 3)).toBe(3)
            expect(clampInt(undefined, 1, 10, 3)).toBe(3)
        })
    })

    describe('clampFloat', () => {
        it('clamps floats within [min, max] without rounding', () => {
            expect(clampFloat(0.45, 0, 1, 0.5)).toBe(0.45)
            expect(clampFloat(-0.2, 0, 1, 0.5)).toBe(0)
            expect(clampFloat(1.75, 0, 1, 0.5)).toBe(1)
        })

        it('parses numeric strings', () => {
            expect(clampFloat('0.33', 0, 1, 0.5)).toBeCloseTo(0.33)
            expect(clampFloat('2.5', 0, 1, 0.5)).toBe(1)
        })

        it('returns fallback for non-finite values', () => {
            expect(clampFloat(NaN, 0, 1, 0.5)).toBe(0.5)
            expect(clampFloat(Infinity, 0, 1, 0.5)).toBe(0.5)
            expect(clampFloat('not-a-number', 0, 1, 0.5)).toBe(0.5)
            expect(clampFloat(undefined, 0, 1, 0.5)).toBe(0.5)
        })
    })
})
