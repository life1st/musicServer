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

    it('runs album metadata backfill once and skips subsequent startups via marker file', async () => {
        const { LibraryModel } = await import('../../src/model/libraryModel')
        const { runAlbumMetaBackfillOnce } = await import('../../src/utils/albumBackfill')
        const dbDir = path.join(tmpRoot, 'backfill_once_db')
        await fs.mkdir(dbDir, { recursive: true })
        // Write a real legacy albumModel JSONL row without addedAt/namePinyin/artistPinyin
        await fs.writeFile(
            path.join(dbDir, 'albumModel'),
            `${JSON.stringify({
                _id: 'legacy-doc-1',
                albumId: 'alb-1',
                name: '叶惠美',
                artist: '周杰伦',
                musicIds: ['t1', 't2'],
            })}\n`,
            'utf8',
        )
        const lib = new LibraryModel(dbDir)
        const alb = new AlbumModel(dbDir)
        try {
            await lib.bulkInsert([
                {
                    id: 't1',
                    path: '/music/a/1.mp3',
                    title: 'Track 1',
                    artist: '周杰伦',
                    album: '叶惠美',
                    albumId: 'alb-1',
                    genre: '',
                    size: 100,
                    addedAt: 5000,
                    extraInfo: {},
                },
                {
                    id: 't2',
                    path: '/music/a/2.mp3',
                    title: 'Track 2',
                    artist: '周杰伦',
                    album: '叶惠美',
                    albumId: 'alb-1',
                    genre: '',
                    size: 100,
                    addedAt: 9000,
                    extraInfo: {},
                },
            ])

            const first = await runAlbumMetaBackfillOnce({ dbDir, library: lib, albums: alb })
            expect(first.skipped).toBe(false)
            expect(first.summary?.backfilledAddedAt).toBe(1)

            const updated = await alb.getAlbum('alb-1')
            expect(updated?.addedAt).toBe(9000)
            expect(updated?.namePinyin).toBeTruthy()
            expect(updated?.artistPinyin).toBeTruthy()

            const second = await runAlbumMetaBackfillOnce({ dbDir, library: lib, albums: alb })
            expect(second.skipped).toBe(true)
        } finally {
            lib.stopAutocompaction()
            alb.stopAutocompaction()
        }
    })
})
