export type DetectedImageFormat = 'jpeg' | 'png' | 'webp' | 'gif'

export interface ImageDimensions {
    width: number;
    height: number;
    format: DetectedImageFormat;
}

const JPEG_SOF_MARKERS = new Set([
    0xC0, 0xC1, 0xC2, 0xC3,
    0xC5, 0xC6, 0xC7,
    0xC9, 0xCA, 0xCB,
    0xCD, 0xCE, 0xCF,
])

const parsePngDimensions = (buf: Buffer): ImageDimensions | null => {
    if (buf.length < 24) return null
    if (
        buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4E || buf[3] !== 0x47 ||
        buf[4] !== 0x0D || buf[5] !== 0x0A || buf[6] !== 0x1A || buf[7] !== 0x0A
    ) {
        return null
    }
    const width = buf.readUInt32BE(16)
    const height = buf.readUInt32BE(20)
    if (width <= 0 || height <= 0) return null
    return { width, height, format: 'png' }
}

const parseGifDimensions = (buf: Buffer): ImageDimensions | null => {
    if (buf.length < 10) return null
    const header = buf.toString('ascii', 0, 6)
    if (header !== 'GIF87a' && header !== 'GIF89a') return null
    const width = buf.readUInt16LE(6)
    const height = buf.readUInt16LE(8)
    if (width <= 0 || height <= 0) return null
    return { width, height, format: 'gif' }
}

const parseWebpDimensions = (buf: Buffer): ImageDimensions | null => {
    if (buf.length < 30) return null
    if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
        return null
    }
    const chunkTag = buf.toString('ascii', 12, 16)
    if (chunkTag === 'VP8 ') {
        if (buf[23] !== 0x9D || buf[24] !== 0x01 || buf[25] !== 0x2A) return null
        const width = buf.readUInt16LE(26) & 0x3FFF
        const height = buf.readUInt16LE(28) & 0x3FFF
        if (width <= 0 || height <= 0) return null
        return { width, height, format: 'webp' }
    }
    if (chunkTag === 'VP8L') {
        if (buf[20] !== 0x2F) return null
        const bits = buf.readUInt32LE(21)
        const width = (bits & 0x3FFF) + 1
        const height = ((bits >> 14) & 0x3FFF) + 1
        return { width, height, format: 'webp' }
    }
    if (chunkTag === 'VP8X') {
        const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16))
        const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16))
        return { width, height, format: 'webp' }
    }
    return null
}

const parseJpegDimensions = (buf: Buffer): ImageDimensions | null => {
    if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null
    let offset = 2
    while (offset < buf.length) {
        if (buf[offset] !== 0xFF) {
            offset += 1
            continue
        }
        while (offset < buf.length && buf[offset] === 0xFF) {
            offset += 1
        }
        if (offset >= buf.length) break
        const marker = buf[offset]
        offset += 1

        if (marker === 0xD9 || marker === 0xDA) break
        if (marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) continue

        if (offset + 2 > buf.length) break
        const segmentLength = buf.readUInt16BE(offset)
        if (segmentLength < 2 || offset + segmentLength > buf.length) break

        if (JPEG_SOF_MARKERS.has(marker)) {
            if (segmentLength < 7) return null
            const height = buf.readUInt16BE(offset + 3)
            const width = buf.readUInt16BE(offset + 5)
            if (width <= 0 || height <= 0) return null
            return { width, height, format: 'jpeg' }
        }
        offset += segmentLength
    }
    return null
}

export const parseImageDimensions = (buf: Buffer): ImageDimensions | null => {
    if (!buf || buf.length < 4) return null
    return (
        parseJpegDimensions(buf) ||
        parsePngDimensions(buf) ||
        parseWebpDimensions(buf) ||
        parseGifDimensions(buf)
    )
}
