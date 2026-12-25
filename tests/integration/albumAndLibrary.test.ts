import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import ID3 from 'node-id3'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'

describe('AlbumModel, Library, and Playlist integration', () => {
    let tmpRoot: string
    let musicDir: string
    let AlbumModel: typeof import('../../src/model/albumModel').AlbumModel
    let albumModel: typeof import('../../src/model/albumModel').albumModel
    let Album: typeof import('../../src/controller/album').Album
    let LibraryModel: typeof import('../../src/model/libraryModel').LibraryModel
    let libraryModel: typeof import('../../src/model/libraryModel').libraryModel
    let library: typeof import('../../src/controller/library').library
    let playlistModel: typeof import('../../src/model/playlistModel').playlistModel
    let getMusicData: typeof import('../../src/utils/music').getMusicData

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-album-lib-'))
        const configDir = path.join(tmpRoot, 'config')
        musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        ;({ AlbumModel, albumModel } = await import('../../src/model/albumModel'))
        ;({ Album } = await import('../../src/controller/album'))
        ;({ LibraryModel, libraryModel } = await import('../../src/model/libraryModel'))
        ;({ library } = await import('../../src/controller/library'))
        ;({ playlistModel } = await import('../../src/model/playlistModel'))
        ;({ getMusicData } = await import('../../src/utils/music'))
    })

    afterAll(async () => {
        libraryModel?.stopAutocompaction()
        albumModel?.stopAutocompaction()
        playlistModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('AlbumModel & Album protect cover, serialize concurrent writes, support $or search, and delete empty albums', async () => {
        const testAlbumDbDir = path.join(tmpRoot, 'album_db_test')
        const model = new AlbumModel(testAlbumDbDir)
        const ctrl = new Album(model)
        try {
            await model.updateAlbum({
                albumInfo: {
                    albumId: 'alb-1',
                    name: 'Jay Album',
                    artist: 'Jay Chou',
                    coverId: 'cov-1',
                    coverUrl: '/tmp/cov-1.jpg',
                    musicIds: ['m1'],
                },
                musicId: 'm1',
            })

            await model.updateAlbum({
                albumInfo: {
                    albumId: 'alb-1',
                    name: '未知专辑-Jay',
                    artist: 'Jay Chou',
                    coverId: '',
                    coverUrl: '',
                    musicIds: ['m2'],
                },
                musicId: 'm2',
            })

            const afterMerge = await model.getAlbum('alb-1')
            expect(afterMerge?.coverId).toBe('cov-1')
            expect(afterMerge?.coverUrl).toBe('/tmp/cov-1.jpg')
            expect(afterMerge?.name).toBe('Jay Album')
            expect(afterMerge?.musicIds.sort()).toEqual(['m1', 'm2'])

            const concurrentIds = Array.from({ length: 15 }, (_, idx) => `c-${idx}`)
            await Promise.all(concurrentIds.map(id => model.updateAlbum({
                albumInfo: { albumId: 'alb-conc', name: 'Concurrent', artist: 'Tester', musicIds: [id] },
                musicId: id,
            })))
            const concAlbum = await model.getAlbum('alb-conc')
            expect(concAlbum?.musicIds).toHaveLength(15)

            const byName = await ctrl.searchAlbums('Jay', 0, 10)
            expect(byName).toHaveLength(1)
            const bySpecial = await ctrl.searchAlbums('[a+b*(c)', 0, 10)
            expect(bySpecial).toEqual([])

            for (let i = 0; i < 40; i++) {
                await model.updateAlbum({
                    albumInfo: { albumId: `empty-${i}`, name: `Empty ${i}`, artist: 'None', musicIds: [] },
                })
            }
            const removedCount = await model.deleteEmptyAlbums()
            expect(removedCount).toBe(40)
            const remaining = await model.getAlbumListBy({}, { pageNum: 0, limit: 100 })
            expect(remaining).toHaveLength(2)
        } finally {
            model.stopAutocompaction()
        }
    })

    it('library & playlist support safe deleteMusic cascade, ReDoS-safe search, and replaceMusicId', async () => {
        const songPath = path.join(musicDir, 'cascade-song.mp3')
        await fs.writeFile(songPath, Buffer.alloc(64, 0))
        await libraryModel.updateMusic({
            id: 'song-1',
            path: songPath,
            title: 'Hello World',
            artist: 'Tester',
            album: 'Demo',
            genre: 'Pop',
            albumId: 'alb-del',
            size: 64,
            extraInfo: {},
        })

        await albumModel.updateAlbum({
            albumInfo: { albumId: 'alb-del', name: 'Demo', artist: 'Tester', musicIds: ['song-1'] },
            musicId: 'song-1',
        })
        const pl = await playlistModel.createPlaylist({ title: 'Favorites' })
        await playlistModel.updatePlaylist(pl.id, { id: 'song-1' })

        const regRes = await library.searchMusic('[*(a+)+$', { pageNum: 0, limit: 10 })
        expect(regRes).toEqual([])

        const wordRes = await library.searchMusic('world demo hello', { pageNum: 0, limit: 10 })
        expect(wordRes).toHaveLength(1)

        await albumModel.replaceMusicId('song-1', 'song-1-new', 'alb-del')
        await playlistModel.replaceMusicId('song-1', 'song-1-new')
        expect((await albumModel.getAlbum('alb-del'))?.musicIds).toEqual(['song-1-new'])
        expect((await playlistModel.getPlaylist(pl.id))?.musicIds).toEqual(['song-1-new'])

        const missingState = await library.deleteMusic('does-not-exist')
        expect(missingState).toBe(2)

        await libraryModel.updateMusic({
            id: 'song-1-new',
            path: songPath,
            title: 'Hello World',
            artist: 'Tester',
            album: 'Demo',
            genre: 'Pop',
            albumId: 'alb-del',
            size: 64,
            extraInfo: {},
        })
        const delState = await library.deleteMusic('song-1-new')
        expect(delState).toBe(0)
        expect((await albumModel.getAlbum('alb-del'))?.musicIds).toEqual([])
        expect((await playlistModel.getPlaylist(pl.id))?.musicIds).toEqual([])
    })

    it('updateMusic & updateMeta deduplicate stale prevId and serialize concurrent updates', async () => {
        const dedupDbDir = path.join(tmpRoot, 'dedup_update_test')
        await fs.mkdir(dedupDbDir, { recursive: true })
        const model = new LibraryModel(dedupDbDir)
        try {
            await model.updateMusic({
                id: 'id-old',
                path: '/music/dedup/song.mp3',
                title: 'Original',
                artist: 'Artist',
                album: 'Album',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            })

            await model.updateMusic({
                id: 'id-new',
                path: '/music/dedup/song.mp3',
                title: 'Updated 1',
                artist: 'Artist',
                album: 'Album',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            }, { prevId: 'id-old' })

            await model.updateMusic({
                id: 'id-new',
                path: '/music/dedup/song.mp3',
                title: 'Updated 2',
                artist: 'Artist',
                album: 'Album',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            }, { prevId: 'id-old' })

            await model.updateMusic({
                id: 'id-newer',
                path: '/music/dedup/song.mp3',
                title: 'Updated 3',
                artist: 'Artist',
                album: 'Album',
                genre: 'Pop',
                size: 100,
                extraInfo: {},
            }, { prevId: 'id-old' })

            const byPath = await model.getMusicBy({ path: '/music/dedup/song.mp3' })
            expect(byPath).toHaveLength(1)
            expect(byPath[0].id).toBe('id-newer')
            expect(byPath[0].title).toBe('Updated 3')

            const metaPath = path.join(musicDir, 'concurrent-meta.mp3')
            const mp3Buf = ID3.write({ title: 'Before', artist: 'Artist', album: 'Album' }, Buffer.alloc(256, 0x22))
            await fs.writeFile(metaPath, mp3Buf)
            const initialMeta = await getMusicData(metaPath, { extractCover: false })
            await libraryModel.updateMusic(initialMeta)

            const results = await Promise.all([
                library.updateMeta(initialMeta.id, { title: 'After A', artist: 'Artist', album: 'Album' }),
                library.updateMeta(initialMeta.id, { title: 'After B', artist: 'Artist', album: 'Album' }),
            ])
            const afterRows = await libraryModel.getMusicBy({ path: metaPath })
            expect(afterRows).toHaveLength(1)
            expect(results.filter(Boolean)).toHaveLength(1)
            expect(['After A', 'After B']).toContain(afterRows[0].title)
        } finally {
            model.stopAutocompaction()
        }
    })
})
