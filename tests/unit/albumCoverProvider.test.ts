import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
    coverHttpClient,
    detectImageExtension,
    isAllowedCoverImageUrl,
    COVER_MISS_COOLDOWN_MS,
} from '../../src/utils/coverProviderShared'
import {
    albumCoverFetcher,
    scoreAlbumCandidate,
    searchAlbumCoverCandidates,
} from '../../src/utils/albumCoverProvider'
import { searchArtistCoverCandidates } from '../../src/utils/artistCoverProvider'
import { writeAlbumDirCover } from '../../src/utils/cover'
import type { Album } from '../../src/types/Album'

describe('coverProviderShared', () => {
    it('validates allowed cover image hosts and rejects SSRF targets', () => {
        expect(isAllowedCoverImageUrl('https://p1.music.126.net/abc/123.jpg')).toBe(true)
        expect(isAllowedCoverImageUrl('https://is1-ssl.mzstatic.com/image/thumb/Music/1000x1000bb.jpg')).toBe(true)
        expect(isAllowedCoverImageUrl('https://e-cdns-images.dzcdn.net/images/cover/abc/1000x1000.jpg')).toBe(true)

        expect(isAllowedCoverImageUrl('http://127.0.0.1:8080/secret.jpg')).toBe(false)
        expect(isAllowedCoverImageUrl('http://localhost/cover.jpg')).toBe(false)
        expect(isAllowedCoverImageUrl('https://evil.example.com/cover.jpg')).toBe(false)
        expect(isAllowedCoverImageUrl('file:///etc/passwd')).toBe(false)
        expect(isAllowedCoverImageUrl('')).toBe(false)
    })

    it('detects jpeg, png, and webp headers', () => {
        const jpg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0])
        const png = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0])
        const webp = Buffer.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])
        const invalid = Buffer.from('not-an-image-at-all')

        expect(detectImageExtension(jpg)).toBe('.jpg')
        expect(detectImageExtension(png)).toBe('.png')
        expect(detectImageExtension(webp)).toBe('.webp')
        expect(detectImageExtension(invalid)).toBeNull()
    })
})

describe('albumCoverProvider', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('scores album candidates accurately including compilations', () => {
        expect(scoreAlbumCandidate('七里香', '周杰伦', '七里香', '周杰伦')).toBe(100)
        expect(scoreAlbumCandidate('七里香', '周杰伦', '七里香', '其他歌手')).toBeLessThan(65)
        expect(scoreAlbumCandidate('Now That\'s What I Call Music', '群星', 'Now That\'s What I Call Music', 'Various Artists')).toBe(100)
        expect(scoreAlbumCandidate('七里香', '周杰伦', '完全无关', '周杰伦')).toBe(0)
    })

    it('aggregates and sorts album candidates across Netease, iTunes, and Deezer', async () => {
        vi.spyOn(coverHttpClient, 'get').mockImplementation(async (url: string) => {
            if (url.includes('music.163.com')) {
                return {
                    data: {
                        result: {
                            albums: [
                                {
                                    id: 1,
                                    name: '七里香',
                                    picUrl: 'http://p1.music.126.net/netease-cover.jpg',
                                    artist: { name: '周杰伦' },
                                },
                            ],
                        },
                    },
                } as any
            }
            if (url.includes('itunes.apple.com')) {
                return {
                    data: {
                        results: [
                            {
                                collectionId: 2,
                                collectionName: '七里香',
                                artistName: '周杰伦',
                                artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg',
                            },
                        ],
                    },
                } as any
            }
            if (url.includes('api.deezer.com')) {
                return {
                    data: {
                        data: [
                            {
                                id: 3,
                                title: '七里香',
                                cover_xl: 'https://e-cdns-images.dzcdn.net/images/cover/dz/1000x1000.jpg',
                                cover_medium: 'https://e-cdns-images.dzcdn.net/images/cover/dz/250x250.jpg',
                                artist: { name: '周杰伦' },
                            },
                        ],
                    },
                } as any
            }
            return { data: {} } as any
        })

        const candidates = await searchAlbumCoverCandidates({
            albumName: '七里香',
            artistName: '周杰伦',
        })
        expect(candidates).toHaveLength(3)
        expect(candidates[0].provider).toBe('netease')
        expect(candidates[0].imageUrl).toBe('https://p1.music.126.net/netease-cover.jpg')
        const itunes = candidates.find(c => c.provider === 'itunes')
        expect(itunes?.imageUrl).toContain('1000x1000bb.jpg')
        expect(itunes?.previewUrl).toContain('300x300bb.jpg')
    })

    it('aggregates artist candidates across Netease and Deezer', async () => {
        vi.spyOn(coverHttpClient, 'get').mockImplementation(async (url: string) => {
            if (url.includes('music.163.com')) {
                return {
                    data: {
                        result: {
                            artists: [
                                {
                                    id: 10,
                                    name: '周杰伦',
                                    alias: ['Jay Chou'],
                                    picUrl: 'https://p2.music.126.net/jay.jpg',
                                },
                            ],
                        },
                    },
                } as any
            }
            if (url.includes('api.deezer.com')) {
                return {
                    data: {
                        data: [
                            {
                                id: 20,
                                name: 'Jay Chou',
                                picture_xl: 'https://e-cdns-images.dzcdn.net/images/artist/jay/1000x1000.jpg',
                                picture_medium: 'https://e-cdns-images.dzcdn.net/images/artist/jay/250x250.jpg',
                            },
                        ],
                    },
                } as any
            }
            return { data: {} } as any
        })

        const candidates = await searchArtistCoverCandidates({ artistName: '周杰伦' })
        expect(candidates).toHaveLength(2)
        expect(candidates[0].provider).toBe('netease')
        expect(candidates[0].score).toBe(100)
    })

    it('respects shouldFetch rules for unknown, manual, existing, and cooldown albums', () => {
        const base: Album = {
            albumId: 'a1',
            name: 'Fantasy',
            artist: 'Jay Chou',
            musicIds: ['m1'],
        }
        expect(albumCoverFetcher.shouldFetch(base, false)).toBe(true)
        expect(albumCoverFetcher.shouldFetch({ ...base, name: '未知专辑-Jay' }, false)).toBe(false)
        expect(albumCoverFetcher.shouldFetch({ ...base, coverSource: 'manual' }, false)).toBe(false)
        expect(albumCoverFetcher.shouldFetch({ ...base, coverUrl: '/tmp/a1.jpg' }, false)).toBe(false)
        expect(albumCoverFetcher.shouldFetch({ ...base, coverMissAt: Date.now() - 1000 }, false)).toBe(false)
        expect(albumCoverFetcher.shouldFetch({ ...base, coverMissAt: Date.now() - COVER_MISS_COOLDOWN_MS - 1000 }, false)).toBe(true)
        expect(albumCoverFetcher.shouldFetch({ ...base, coverUrl: '/tmp/a1.jpg' }, true)).toBe(true)
    })
})

describe('writeAlbumDirCover', () => {
    it('writes cover into album subdirectory, cleans stale ext on overwrite, and refuses musicDir root', async () => {
        const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'album-cover-test-'))
        const albumDir = path.join(tmpRoot, 'Artist', 'Album')
        await fs.mkdir(albumDir, { recursive: true })
        const sampleJpg = Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 5, 6, 7, 8])
        const samplePng = Buffer.from([0x89, 0x50, 0x4E, 0x47, 1, 2, 3, 4, 5, 6, 7, 8])

        try {
            const rootWritten = await writeAlbumDirCover(tmpRoot, sampleJpg, '.jpg', { musicDir: tmpRoot })
            expect(rootWritten).toBe(false)

            const outsideWritten = await writeAlbumDirCover(os.tmpdir(), sampleJpg, '.jpg', { musicDir: tmpRoot })
            expect(outsideWritten).toBe(false)

            const first = await writeAlbumDirCover(albumDir, samplePng, '.png', { musicDir: tmpRoot, overwrite: true })
            expect(first).toBe(true)
            expect(await fs.readFile(path.join(albumDir, 'cover.png'))).toEqual(samplePng)

            const skipped = await writeAlbumDirCover(albumDir, sampleJpg, '.jpg', { musicDir: tmpRoot, overwrite: false })
            expect(skipped).toBe(false)

            const replaced = await writeAlbumDirCover(albumDir, sampleJpg, '.jpg', { musicDir: tmpRoot, overwrite: true })
            expect(replaced).toBe(true)
            expect(await fs.readFile(path.join(albumDir, 'cover.jpg'))).toEqual(sampleJpg)
            await expect(fs.stat(path.join(albumDir, 'cover.png'))).rejects.toThrow()
        } finally {
            await fs.rm(tmpRoot, { recursive: true, force: true })
        }
    })
})
