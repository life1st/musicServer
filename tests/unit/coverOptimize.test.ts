import path from 'path'
import { describe, it, expect } from 'vitest'
import { parseImageDimensions } from '../../src/utils/imageDimensions'
import {
    buildCoverOptimizeArgs,
    COVER_MAX_BYTES,
    COVER_MAX_DIMENSION,
    getCoverCachePath,
    getImageContentType,
    isRawCoverQuery,
    shouldOptimizeCover,
} from '../../src/utils/coverOptimize'
import { resolveTranscodeCacheDir } from '../../src/utils/path'

const makePngHeader = (width: number, height: number): Buffer => {
    const buf = Buffer.alloc(24)
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).copy(buf, 0)
    buf.writeUInt32BE(13, 8)
    buf.write('IHDR', 12, 'ascii')
    buf.writeUInt32BE(width, 16)
    buf.writeUInt32BE(height, 20)
    return buf
}

const makeJpegHeader = (width: number, height: number): Buffer => {
    return Buffer.from([
        0xFF, 0xD8,
        0xFF, 0xE0, 0x00, 0x04, 0x00, 0x00,
        0xFF, 0xC0, 0x00, 0x0B, 0x08,
        (height >> 8) & 0xFF, height & 0xFF,
        (width >> 8) & 0xFF, width & 0xFF,
        0x03, 0x01, 0x11, 0x00,
        0xFF, 0xD9,
    ])
}

const makeGifHeader = (width: number, height: number): Buffer => {
    const buf = Buffer.alloc(10)
    buf.write('GIF89a', 0, 'ascii')
    buf.writeUInt16LE(width, 6)
    buf.writeUInt16LE(height, 8)
    return buf
}

const makeWebpVp8xHeader = (width: number, height: number): Buffer => {
    const buf = Buffer.alloc(30)
    buf.write('RIFF', 0, 'ascii')
    buf.write('WEBP', 8, 'ascii')
    buf.write('VP8X', 12, 'ascii')
    const w = width - 1
    const h = height - 1
    buf[24] = w & 0xFF
    buf[25] = (w >> 8) & 0xFF
    buf[26] = (w >> 16) & 0xFF
    buf[27] = h & 0xFF
    buf[28] = (h >> 8) & 0xFF
    buf[29] = (h >> 16) & 0xFF
    return buf
}

describe('imageDimensions', () => {
    it('parses PNG, JPEG, GIF, and WebP VP8X dimensions', () => {
        expect(parseImageDimensions(makePngHeader(1200, 800))).toEqual({ width: 1200, height: 800, format: 'png' })
        expect(parseImageDimensions(makeJpegHeader(640, 480))).toEqual({ width: 640, height: 480, format: 'jpeg' })
        expect(parseImageDimensions(makeGifHeader(320, 240))).toEqual({ width: 320, height: 240, format: 'gif' })
        expect(parseImageDimensions(makeWebpVp8xHeader(1000, 1000))).toEqual({ width: 1000, height: 1000, format: 'webp' })
    })

    it('returns null for invalid or truncated buffers', () => {
        expect(parseImageDimensions(Buffer.alloc(0))).toBeNull()
        expect(parseImageDimensions(Buffer.from('not-an-image'))).toBeNull()
    })
})

describe('coverOptimize pure helpers', () => {
    it('detects when cover exceeds 500px or 200KB limits', () => {
        expect(shouldOptimizeCover(100 * 1024, { width: 500, height: 500 })).toBe(false)
        expect(shouldOptimizeCover(COVER_MAX_BYTES, { width: COVER_MAX_DIMENSION, height: COVER_MAX_DIMENSION })).toBe(false)
        expect(shouldOptimizeCover(COVER_MAX_BYTES + 1, { width: 300, height: 300 })).toBe(true)
        expect(shouldOptimizeCover(50 * 1024, { width: 501, height: 300 })).toBe(true)
        expect(shouldOptimizeCover(50 * 1024, { width: 300, height: 501 })).toBe(true)
        expect(shouldOptimizeCover(COVER_MAX_BYTES + 1, null)).toBe(true)
        expect(shouldOptimizeCover(50 * 1024, null)).toBe(false)
    })

    it('parses raw query flags correctly', () => {
        expect(isRawCoverQuery('1')).toBe(true)
        expect(isRawCoverQuery('true')).toBe(true)
        expect(isRawCoverQuery('raw')).toBe(true)
        expect(isRawCoverQuery('original')).toBe(true)
        expect(isRawCoverQuery('0')).toBe(false)
        expect(isRawCoverQuery(undefined)).toBe(false)
    })

    it('generates deterministic cover cache paths and ffmpeg optimize args', () => {
        const a = getCoverCachePath('/config/cover/abc.jpg', '/config/cover_cache')
        const b = getCoverCachePath('/config/cover/abc.jpg', '/config/cover_cache')
        const c = getCoverCachePath('/config/cover/def.jpg', '/config/cover_cache')
        expect(a).toBe(b)
        expect(a).not.toBe(c)
        expect(a).toMatch(/\/config\/cover_cache\/[a-f0-9]{64}\.jpg$/)

        const args = buildCoverOptimizeArgs('/in/big.png', '/out/small.jpg', { maxDimension: 500, quality: 8 })
        expect(args).toContain('-vf')
        expect(args).toContain("scale='min(500,iw)':'min(500,ih)':force_original_aspect_ratio=decrease,format=yuvj420p")
        expect(args).toContain('-q:v')
        expect(args).toContain('8')
        expect(args[args.length - 1]).toBe('/out/small.jpg')
    })

    it('resolves image content types from detected format or file extension', () => {
        expect(getImageContentType('/a/b.jpg', 'png')).toBe('image/png')
        expect(getImageContentType('/a/b.webp')).toBe('image/webp')
        expect(getImageContentType('/a/b.unknown')).toBe('image/jpeg')
    })
})

describe('resolveTranscodeCacheDir', () => {
    it('uses MUSIC_SERVER_TRANSCODE_DIR when configured', () => {
        const dir = resolveTranscodeCacheDir({
            envDir: ' /mnt/transcode ',
            legacyEnvDir: '',
            configDir: '/config',
            isDev: false,
            dirExists: () => false,
        })
        expect(dir).toBe(path.resolve('/mnt/transcode'))
    })

    it('falls back to legacy env var when primary env is unset', () => {
        const dir = resolveTranscodeCacheDir({
            envDir: '',
            legacyEnvDir: '/mnt/legacy-transcode',
            configDir: '/config',
            isDev: true,
            dirExists: () => false,
        })
        expect(dir).toBe(path.resolve('/mnt/legacy-transcode'))
    })

    it('uses /transcode volume automatically in production when mounted', () => {
        const dir = resolveTranscodeCacheDir({
            envDir: '',
            legacyEnvDir: '',
            configDir: '/config',
            isDev: false,
            defaultVolumeDir: '/transcode',
            dirExists: (target) => target === '/transcode',
        })
        expect(dir).toBe(path.resolve('/transcode'))
    })

    it('keeps default CONFIG_DIR/transcode_cache when unconfigured', () => {
        const prodDefault = resolveTranscodeCacheDir({
            envDir: '',
            legacyEnvDir: '',
            configDir: '/config',
            isDev: false,
            defaultVolumeDir: '/transcode',
            dirExists: () => false,
        })
        expect(prodDefault).toBe(path.join('/config', 'transcode_cache'))

        const devDefault = resolveTranscodeCacheDir({
            envDir: '',
            legacyEnvDir: '',
            configDir: '/tmp/config',
            isDev: true,
            defaultVolumeDir: '/transcode',
            dirExists: () => true,
        })
        expect(devDefault).toBe(path.join('/tmp/config', 'transcode_cache'))
    })
})
