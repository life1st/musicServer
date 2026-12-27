import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { AlbumModel } from '../../src/model/albumModel'
import { LibraryModel, type MusicDoc } from '../../src/model/libraryModel'
import type { Music } from '../../src/types/Music'

const tempDirs: string[] = []

const createTempDir = async (): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'music-server-docid-'))
    tempDirs.push(dir)
    return dir
}

const makeTrack = (overrides: Partial<Music> & { id: string; path: string }): Music => ({
    id: overrides.id,
    path: overrides.path,
    title: overrides.title ?? 'Song',
    artist: overrides.artist ?? 'Artist',
    album: overrides.album ?? 'Album',
    genre: overrides.genre ?? '',
    size: overrides.size ?? 1024,
    extraInfo: {},
    ...overrides,
})

afterEach(async () => {
    while (tempDirs.length > 0) {
        const dir = tempDirs.pop()
        if (dir) {
            await fs.rm(dir, { recursive: true, force: true })
        }
    }
})

describe('LibraryModel & AlbumModel _id immutability', () => {
    it('updates duplicate-id music docs without triggering NeDB _id change error', async () => {
        const dir = await createTempDir()
        const library = new LibraryModel(dir)
        try {
            await library.bulkInsert([
                makeTrack({ id: 'dup-id', path: '/music/a/01.flac', albumId: 'old-a' }),
                makeTrack({ id: 'dup-id', path: '/music/b/01.wav', albumId: 'old-b' }),
            ])

            const docs = await library.getMusicListBy({ ids: ['dup-id'] })
            expect(docs).toHaveLength(2)

            for (const doc of docs) {
                const targetAlbumId = doc.path.includes('/a/') ? 'new-a' : 'new-b'
                const ok = await library.updateMusic({
                    ...doc,
                    albumId: targetAlbumId,
                })
                expect(ok).toBe(true)
            }

            const updatedDocs = await library.getMusicListBy({ ids: ['dup-id'] })
            expect(updatedDocs).toHaveLength(2)
            const byPath = new Map(updatedDocs.map(d => [d.path, d.albumId]))
            expect(byPath.get('/music/a/01.flac')).toBe('new-a')
            expect(byPath.get('/music/b/01.wav')).toBe('new-b')
        } finally {
            library.stopAutocompaction()
        }
    })

    it('preserves existing _id when updateMusic receives a mismatched _id', async () => {
        const dir = await createTempDir()
        const library = new LibraryModel(dir)
        try {
            await library.bulkInsert([
                makeTrack({ id: 'track-1', path: '/music/track-1.flac', albumId: 'old-album' }),
            ])
            const existing = await library.getMusic('track-1')
            expect(existing?._id).toBeTruthy()

            const incomingWithWrongDocId: MusicDoc = {
                ...existing!,
                _id: 'non-existent-doc-id',
                albumId: 'new-album',
            }
            const ok = await library.updateMusic(incomingWithWrongDocId)
            expect(ok).toBe(true)

            const after = await library.getMusic('track-1')
            expect(after?._id).toBe(existing?._id)
            expect(after?.albumId).toBe('new-album')
        } finally {
            library.stopAutocompaction()
        }
    })

    it('ignores incoming _id in bulkUpsert', async () => {
        const dir = await createTempDir()
        const library = new LibraryModel(dir)
        try {
            await library.bulkInsert([
                makeTrack({ id: 'track-2', path: '/music/track-2.flac', title: 'Old Title' }),
            ])
            const existing = await library.getMusic('track-2')
            expect(existing?._id).toBeTruthy()

            const res = await library.bulkUpsert([
                {
                    ...existing!,
                    _id: 'different-doc-id',
                    title: 'New Title',
                } as Music,
            ])
            expect(res).toEqual({ added: 0, updated: 1 })

            const after = await library.getMusic('track-2')
            expect(after?._id).toBe(existing?._id)
            expect(after?.title).toBe('New Title')
        } finally {
            library.stopAutocompaction()
        }
    })

    it('ignores incoming _id in AlbumModel.updateAlbum', async () => {
        const dir = await createTempDir()
        const library = new LibraryModel(dir)
        const albums = new AlbumModel(dir, library)
        try {
            await albums.updateAlbum({
                albumInfo: {
                    albumId: 'alb-1',
                    name: 'Original Album',
                    artist: 'Artist',
                    musicIds: ['m1'],
                },
            })
            const existing = await albums.getAlbum('alb-1')
            expect(existing?._id).toBeTruthy()

            const ok = await albums.updateAlbum({
                albumInfo: {
                    ...existing!,
                    _id: 'different-album-doc-id',
                    name: 'Updated Album',
                } as any,
            })
            expect(ok).toBe(true)

            const after = await albums.getAlbum('alb-1')
            expect(after?._id).toBe(existing?._id)
            expect(after?.name).toBe('Updated Album')
        } finally {
            albums.stopAutocompaction()
            library.stopAutocompaction()
        }
    })
})
