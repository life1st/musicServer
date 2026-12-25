import { describe, it, expect } from 'vitest'
import {
    clamp,
    deriveDynamicAccentTokens,
    hslToRgb,
    rgbToHex,
    rgbToHsl,
    rgbToRgba,
} from '../../src/static/utils/coverColor'

describe('coverColor utils', () => {
    it('clamp restricts numbers to [min, max]', () => {
        expect(clamp(5, 0, 10)).toBe(5)
        expect(clamp(-3, 0, 10)).toBe(0)
        expect(clamp(42, 0, 10)).toBe(10)
    })

    it('rgbToHsl and hslToRgb round-trip accurately across primary and neutral colors', () => {
        const samples = [
            { r: 255, g: 0, b: 0 },
            { r: 0, g: 255, b: 0 },
            { r: 0, g: 0, b: 255 },
            { r: 128, g: 128, b: 128 },
            { r: 34, g: 139, b: 230 },
            { r: 240, g: 180, b: 60 },
            { r: 15, g: 15, b: 15 },
            { r: 250, g: 250, b: 250 },
        ]
        for (const rgb of samples) {
            const [h, s, l] = rgbToHsl(rgb.r, rgb.g, rgb.b)
            const back = hslToRgb(h, s, l)
            expect(Math.abs(back.r - rgb.r)).toBeLessThanOrEqual(1)
            expect(Math.abs(back.g - rgb.g)).toBeLessThanOrEqual(1)
            expect(Math.abs(back.b - rgb.b)).toBeLessThanOrEqual(1)
        }
        // Negative / overflow hue wraps modulo 360
        expect(hslToRgb(-120, 1, 0.5)).toEqual(hslToRgb(240, 1, 0.5))
        expect(hslToRgb(480, 1, 0.5)).toEqual(hslToRgb(120, 1, 0.5))
    })

    it('rgbToHex and rgbToRgba round and clamp channels safely', () => {
        expect(rgbToHex({ r: 0, g: 15, b: 255 })).toBe('#000fff')
        expect(rgbToHex({ r: -10, g: 127.6, b: 300 })).toBe('#0080ff')
        expect(rgbToRgba({ r: 10, g: 20, b: 30 }, 0.16)).toBe('rgba(10, 20, 30, 0.16)')
        expect(rgbToRgba({ r: -5, g: 20.4, b: 999 }, 0.5)).toBe('rgba(0, 20, 255, 0.5)')
    })

    it('deriveDynamicAccentTokens handles saturated, dark, bright, and neutral inputs', () => {
        const vibrant = deriveDynamicAccentTokens({ r: 220, g: 60, b: 40 })
        expect(vibrant.darkAccent).toMatch(/^#[0-9a-f]{6}$/)
        expect(vibrant.lightAccent).toMatch(/^#[0-9a-f]{6}$/)
        expect(vibrant.darkAccentSoft).toMatch(/^rgba\(\d+, \d+, \d+, 0\.16\)$/)
        expect(vibrant.lightAccentSoft).toMatch(/^rgba\(\d+, \d+, \d+, 0\.12\)$/)

        // Neutral gray keeps low saturation within [0.08, 0.18]
        const gray = deriveDynamicAccentTokens({ r: 120, g: 120, b: 120 })
        const darkGrayRgb = {
            r: parseInt(gray.darkAccent.slice(1, 3), 16),
            g: parseInt(gray.darkAccent.slice(3, 5), 16),
            b: parseInt(gray.darkAccent.slice(5, 7), 16),
        }
        const [, graySat, grayLight] = rgbToHsl(darkGrayRgb.r, darkGrayRgb.g, darkGrayRgb.b)
        expect(graySat).toBeGreaterThanOrEqual(0.07)
        expect(graySat).toBeLessThanOrEqual(0.19)
        expect(grayLight).toBeCloseTo(0.6, 1)

        // Pure black / pure white extremes still produce valid readable hex tokens
        const black = deriveDynamicAccentTokens({ r: 0, g: 0, b: 0 })
        const white = deriveDynamicAccentTokens({ r: 255, g: 255, b: 255 })
        expect(black.darkAccent).toMatch(/^#[0-9a-f]{6}$/)
        expect(white.lightAccent).toMatch(/^#[0-9a-f]{6}$/)
        expect(black.lightAccent).not.toBe('#000000')
        expect(white.darkAccent).not.toBe('#ffffff')
    })
})
