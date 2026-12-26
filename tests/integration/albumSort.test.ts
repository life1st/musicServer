import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { Album } from '../../src/types/Album'

const makeAlbum = (overrides: Partial<Album> & { albumId: string }): Album => ({
    albumId: overrides.albumId,
    name: overrides.name ?? overrides.albumId,
    artist: overrides.artist ?? 'Tester',
    musicIds: overrides.musicIds ?? ['m1'],
    ...overrides,
})

describe('AlbumModel sorting & cache invalidation integration', () => {
    let tmpRoot: string
    let AlbumModel: typeof import('../../src/model/albumModel').AlbumModel

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-alb-sort-'))
        process.env.NODE_ENV = 'test'
        ;({ AlbumModel } = await import('../../src/model/albumModel'))
    })

    afterAll(async () => {
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('sorts albums consistently across pages and invalidates cache on writes', async () => {
        const model = new AlbumModel(path.join(tmpRoot, 'db'))
        try {
            await model.bulkInsert([
                makeAlbum({ albumId: 'a1', name: '叶惠美', artist: '周杰伦', year: '2003', addedAt: 1000 }),
                makeAlbum({ albumId: 'a2', name: '八度空间', artist: '周杰伦', year: '2002', addedAt: 3000 }),
                makeAlbum({ albumId: 'a3', name: '预谋邂逅', artist: '阿肆', year: '2013', addedAt: 2000 }),
            ])

            const latestP0 = await model.getAlbumListBy({}, { pageNum: 0, limit: 2, sort: 'latest' })
            const latestP1 = await model.getAlbumListBy({}, { pageNum: 1, limit: 2, sort: 'latest' })
            expect([...latestP0, ...latestP1].map(a => a.albumId)).toEqual(['a2', 'a3', 'a1'])

            const pinyinAll = await model.getAlbumListBy({}, { pageNum: 0, limit: 10, sort: 'pinyin' })
            expect(pinyinAll.map(a => a.albumId)).toEqual(['a2', 'a1', 'a3'])

            const artistAll = await model.getAlbumListBy({}, { pageNum: 0, limit: 10, sort: 'artist' })
            expect(artistAll.map(a => a.albumId)).toEqual(['a3', 'a1', 'a2'])

            const yearAll = await model.getAlbumListBy({}, { pageNum: 0, limit: 10, sort: 'year' })
            expect(yearAll.map(a => a.albumId)).toEqual(['a3', 'a1', 'a2'])

            // Explicit update invalidates cache and preserves addedAt if not explicitly changed
            await model.updateAlbum({
                albumInfo: { albumId: 'a1', name: 'Alpha Album', artist: '周杰伦', year: '2003' },
            })
            const updated = await model.getAlbum('a1')
            expect(updated?.addedAt).toBe(1000)

            const pinyinAfter = await model.getAlbumListBy({}, { pageNum: 0, limit: 10, sort: 'pinyin' })
            expect(pinyinAfter[0].albumId).toBe('a1')

            await model.deleteAlbum('a1')
            const latestAfterDel = await model.getAlbumListBy({}, { pageNum: 0, limit: 10, sort: 'latest' })
            expect(latestAfterDel.map(a => a.albumId)).toEqual(['a2', 'a3'])
        } finally {
            model.stopAutocompaction()
        }
    })

    it('reconciles album latest order with library tracks and persists async backfill without repeating', async () => {
        const { LibraryModel } = await import('../../src/model/libraryModel')
        const { Album: AlbumController } = await import('../../src/controller/album')
        const dbDir = path.join(tmpRoot, 'db-reconcile')
        const lib = new LibraryModel(dbDir)
        const model = new AlbumModel(dbDir, lib)
        const controller = new AlbumController(model)
        try {
            // Insert legacy track without addedAt/mtimeMs directly via raw db, plus normal tracks
            await (lib as any).db.insert([
                { id: 't_legacy', path: '/m/legacy.mp3', title: 'Old', artist: '陈绮贞', album: '还是会寂寞', albumId: 'alb_legacy' },
                { id: 't_mid', path: '/m/mid.mp3', title: 'Mid', artist: '陈绮贞', album: '华丽的冒险', albumId: 'alb_mid', addedAt: 2000 },
                { id: 't_new', path: '/m/new.mp3', title: 'New', artist: '陈绮贞', album: '沙发海', albumId: 'alb_new', addedAt: 5000 },
            ])

            // Simulate corrupted legacy album with Date.now() and stale album with old addedAt
            await model.bulkInsert([
                makeAlbum({ albumId: 'alb_legacy', name: '还是会寂寞', artist: '陈绮贞', year: '2000', addedAt: 9999999999999, musicIds: ['t_legacy'] }),
                makeAlbum({ albumId: 'alb_mid', name: '华丽的冒险', artist: '陈绮贞', year: '2005', addedAt: 2000, musicIds: ['t_mid'] }),
                makeAlbum({ albumId: 'alb_new', name: '沙发海', artist: '陈绮贞', year: '2018', addedAt: 1000, musicIds: ['t_new'] }),
            ])

            const latest = await model.getAlbumListBy({}, { pageNum: 0, limit: 10, sort: 'latest' })
            expect(latest.map(a => a.albumId)).toEqual(['alb_new', 'alb_mid', 'alb_legacy'])

            await model.flushPendingBackfills()

            // Persisted in AlbumModel so future reads/restarts do not fall back again
            expect((await model.getAlbum('alb_legacy'))?.addedAt).toBe(0)
            expect((await model.getAlbum('alb_new'))?.addedAt).toBe(5000)

            // Search artist + sort by release year descending
            const byYear = await controller.searchAlbums('陈绮贞', 0, 10, 'year')
            expect(byYear.map(a => a.albumId)).toEqual(['alb_new', 'alb_mid', 'alb_legacy'])
        } finally {
            model.stopAutocompaction()
            lib.stopAutocompaction()
        }
    })
})
