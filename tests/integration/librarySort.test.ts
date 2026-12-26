import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { Music } from '../../src/types/Music'

const makeTrack = (overrides: Partial<Music> & { id: string }): Music => ({
    id: overrides.id,
    path: overrides.path ?? `/music/${overrides.id}.mp3`,
    title: overrides.title ?? overrides.id,
    artist: overrides.artist ?? 'Tester',
    album: overrides.album ?? 'Album',
    genre: overrides.genre ?? 'Pop',
    size: overrides.size ?? 1024,
    extraInfo: {},
    ...overrides,
})

describe('LibraryModel sorting & cache invalidation integration', () => {
    let tmpRoot: string
    let LibraryModel: typeof import('../../src/model/libraryModel').LibraryModel

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-lib-sort-'))
        process.env.NODE_ENV = 'test'
        ;({ LibraryModel } = await import('../../src/model/libraryModel'))
    })

    afterAll(async () => {
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('sorts across pages consistently, preserves addedAt on update, and invalidates cache on writes', async () => {
        const model = new LibraryModel(path.join(tmpRoot, 'db'))
        try {
            await model.bulkInsert([
                makeTrack({ id: 'm1', title: '晴天', artist: '周杰伦', year: '2003', addedAt: 1000 }),
                makeTrack({ id: 'm2', title: '安静', artist: '周杰伦', year: '2001', addedAt: 3000 }),
                makeTrack({ id: 'm3', title: 'Bridge', artist: '阿肆', year: '2022', addedAt: 2000 }),
            ])

            const latestPage0 = await model.getMusicList(0, 2, 'latest')
            const latestPage1 = await model.getMusicList(1, 2, 'latest')
            expect([...latestPage0, ...latestPage1].map(m => m.id)).toEqual(['m2', 'm3', 'm1'])

            const pinyinAll = await model.getMusicList(0, 10, 'pinyin')
            expect(pinyinAll.map(m => m.id)).toEqual(['m2', 'm3', 'm1'])

            const artistAll = await model.getMusicList(0, 10, 'artist')
            expect(artistAll.map(m => m.id)).toEqual(['m3', 'm2', 'm1'])

            const yearAll = await model.getMusicList(0, 10, 'year')
            expect(yearAll.map(m => m.id)).toEqual(['m3', 'm1', 'm2'])

            // Updating m1 title should preserve original addedAt=1000 and invalidate pinyin cache
            await model.updateMusic(makeTrack({ id: 'm1', title: 'A First Song', artist: '周杰伦', year: '2003' }))
            const updatedDoc = await model.getMusic('m1')
            expect(updatedDoc?.addedAt).toBe(1000)

            const pinyinAfterUpdate = await model.getMusicList(0, 10, 'pinyin')
            expect(pinyinAfterUpdate[0].id).toBe('m1')

            // Deleting m1 should invalidate sort cache
            await model.deleteMusic('m1', { saveToDel: false })
            const latestAfterDelete = await model.getMusicList(0, 10, 'latest')
            expect(latestAfterDelete.map(m => m.id)).toEqual(['m2', 'm3'])
        } finally {
            model.stopAutocompaction()
        }
    })
})
