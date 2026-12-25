import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { computeArtistId } from '../../src/utils/artistParser'

describe('ArtistsUtil integration', () => {
    let tmpRoot: string
    let configDir: string
    let musicDir: string
    let ArtistsUtil: typeof import('../../src/utils/artists').ArtistsUtil
    let libraryModel: typeof import('../../src/model/libraryModel').libraryModel
    let albumModel: typeof import('../../src/model/albumModel').albumModel
    let COVER_DIR: typeof import('../../src/utils/path').COVER_DIR

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-artists-test-'))
        configDir = path.join(tmpRoot, 'config')
        musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        ;({ ArtistsUtil } = await import('../../src/utils/artists'))
        ;({ libraryModel } = await import('../../src/model/libraryModel'))
        ;({ albumModel } = await import('../../src/model/albumModel'))
        ;({ COVER_DIR } = await import('../../src/utils/path'))
    })

    afterAll(async () => {
        libraryModel?.stopAutocompaction()
        albumModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('migrates legacy artists.txt, blocks traversal, and replaces/deletes old cover', async () => {
        const artistsDir = path.join(tmpRoot, 'artists_test')
        const tmpUploadDir = path.join(tmpRoot, 'artists_upload')
        await fs.mkdir(artistsDir, { recursive: true })
        await fs.mkdir(tmpUploadDir, { recursive: true })

        const legacyContent = `${encodeURIComponent('周杰伦')} zhoujielun undefined\n${encodeURIComponent('林俊杰')} linjunjie old.jpg\n`
        await fs.writeFile(path.join(artistsDir, 'artists.txt'), legacyContent, 'utf-8')
        await fs.writeFile(path.join(artistsDir, 'old.jpg'), 'old-cover')

        const util = new ArtistsUtil({ artistsDir, uploadTmpDir: tmpUploadDir })
        const loaded = await util.getArtists()
        expect(loaded).toHaveLength(2)
        expect(loaded[0].cover).toBeUndefined()
        expect(loaded[1].cover).toBe('old.jpg')

        const traversalBlocked = await util.updateArtist({ name: '周杰伦', covername: '../artists.json' })
        expect(traversalBlocked).toBe(false)

        await fs.writeFile(path.join(tmpUploadDir, 'new.png'), 'new-cover')
        const updated = await util.updateArtist({ name: '林俊杰', covername: 'new.png' })
        expect(updated).toBe(true)
        const oldExists = await fs.stat(path.join(artistsDir, 'old.jpg')).catch(() => null)
        expect(oldExists).toBeNull()
        const stream = await util.getCover('林俊杰')
        expect(stream).toBeNull()
        const after = await util.getArtists()
        expect(after[1].cover && after[1].cover.endsWith('.png')).toBeTruthy()
        const coverStream = await util.getCover(after[1].cover)
        expect(coverStream).toBeTruthy()
        coverStream!.destroy()
    })

    it('rebuilds from library, splits collabs, prunes orphans, uses fallback covers, and merges artists', async () => {
        const artistsDir = path.join(tmpRoot, 'artists_rebuild')
        const uploadDir = path.join(tmpRoot, 'upload_rebuild')
        await fs.mkdir(artistsDir, { recursive: true })
        await fs.mkdir(uploadDir, { recursive: true })
        await fs.mkdir(COVER_DIR, { recursive: true })

        const album1Id = '11111111111111111111111111111111'
        const album1CoverPath = path.join(COVER_DIR, `${album1Id}.jpg`)
        await fs.writeFile(album1CoverPath, Buffer.from('fake-album1-jpg'))

        const jjParentDir = path.join(musicDir, '林俊杰')
        const jjAlbumDir = path.join(jjParentDir, '江南')
        await fs.mkdir(jjAlbumDir, { recursive: true })
        const jjLocalArtistCover = path.join(jjParentDir, 'artist.jpg')
        await fs.writeFile(jjLocalArtistCover, Buffer.from('fake-jj-artist-jpg'))

        await libraryModel.bulkUpsert([
            {
                id: 'm1',
                path: path.join(musicDir, '周杰伦/依然范特西/千里之外.mp3'),
                title: '千里之外',
                artist: '周杰伦 / 费玉清',
                artists: ['周杰伦', '费玉清'],
                artistIds: [computeArtistId('周杰伦'), computeArtistId('费玉清')],
                albumArtist: '周杰伦',
                albumArtistIds: [computeArtistId('周杰伦')],
                album: '依然范特西',
                albumId: album1Id,
                genre: 'Pop',
                size: 1000,
                extraInfo: {},
            },
            {
                id: 'm2',
                path: path.join(jjAlbumDir, '江南.mp3'),
                title: '江南',
                artist: '林俊杰',
                artists: ['林俊杰'],
                artistIds: [computeArtistId('林俊杰')],
                albumArtist: '林俊杰',
                albumArtistIds: [computeArtistId('林俊杰')],
                album: '江南',
                albumId: '22222222222222222222222222222222',
                genre: 'Pop',
                size: 1000,
                extraInfo: {},
            },
            {
                id: 'm3',
                path: path.join(musicDir, '合辑/va.mp3'),
                title: '大合唱',
                artist: '群星',
                artists: [],
                artistIds: [],
                album: '年度合辑',
                albumId: '33333333333333333333333333333333',
                genre: 'Pop',
                size: 1000,
                extraInfo: {},
            },
        ])

        await albumModel.bulkUpdateAlbums([
            {
                albumInfo: {
                    albumId: album1Id,
                    name: '依然范特西',
                    artist: '周杰伦',
                    albumArtist: '周杰伦',
                    artistIds: [computeArtistId('周杰伦')],
                    coverUrl: album1CoverPath,
                    musicIds: ['m1'],
                },
                musicIds: ['m1'],
            },
            {
                albumInfo: {
                    albumId: '22222222222222222222222222222222',
                    name: '江南',
                    artist: '林俊杰',
                    albumArtist: '林俊杰',
                    artistIds: [computeArtistId('林俊杰')],
                    musicIds: ['m2'],
                },
                musicIds: ['m2'],
            },
            {
                albumInfo: {
                    albumId: '33333333333333333333333333333333',
                    name: '年度合辑',
                    artist: '群星',
                    isCompilation: true,
                    musicIds: ['m3'],
                },
                musicIds: ['m3'],
            },
        ])

        const util = new ArtistsUtil({ artistsDir, uploadTmpDir: uploadDir, coverDir: COVER_DIR })
        await util.ready

        util.insertArtist({ name: 'GhostArtist' })
        expect((await util.getArtists()).some(a => a.name === 'GhostArtist')).toBe(true)

        const dirArtistCovers = new Map<string, string>([[jjParentDir, jjLocalArtistCover]])
        const stats = await util.rebuildFromLibrary({ dirArtistCovers })
        expect(stats.total).toBe(3) // 周杰伦, 费玉清, 林俊杰 (群星 excluded, GhostArtist pruned)

        const allArtists = await util.getArtists()
        expect(allArtists.map(a => a.name).sort()).toEqual(['周杰伦', '林俊杰', '费玉清'])

        const jay = allArtists.find(a => a.name === '周杰伦')!
        expect(jay.isAlbumArtist).toBe(true)
        expect(jay.albumCount).toBe(1)
        expect(jay.songCount).toBe(1)
        expect(jay.coverSource).toBe('album_fallback')
        expect(jay.cover).toBe(`album_${album1Id}.jpg`)

        const fallbackStream = await util.getCover(jay.cover)
        expect(fallbackStream).toBeTruthy()
        fallbackStream!.destroy()

        const fei = allArtists.find(a => a.name === '费玉清')!
        expect(fei.isAlbumArtist).toBe(false)
        expect(fei.songCount).toBe(1)

        const albumArtistsOnly = await util.getArtists({ albumArtistsOnly: true })
        expect(albumArtistsOnly.map(a => a.name).sort()).toEqual(['周杰伦', '林俊杰'])

        const jj = allArtists.find(a => a.name === '林俊杰')!
        expect(jj.coverSource).toBe('local')
        expect(jj.cover && !jj.cover.startsWith('album_')).toBe(true)

        // Phase 2: getArtistDetail separates owned albums vs appearedSongs
        const jayDetail = await util.getArtistDetail(jay.artistId)
        expect(jayDetail).toBeTruthy()
        expect(jayDetail!.albums).toHaveLength(1)
        expect(jayDetail!.songs).toHaveLength(1)
        expect(jayDetail!.appearedSongs).toHaveLength(0)

        const feiDetail = await util.getArtistDetail(fei.artistId)
        expect(feiDetail).toBeTruthy()
        expect(feiDetail!.albums).toHaveLength(0)
        expect(feiDetail!.songs).toHaveLength(1)
        expect(feiDetail!.appearedSongs).toHaveLength(1)
        expect(feiDetail!.appearedSongs[0].title).toBe('千里之外')

        // Phase 3: mergeArtists persists alias and collapses songs under target
        await libraryModel.bulkUpsert([
            {
                id: 'm4',
                path: path.join(musicDir, 'JayChou/fantasy.mp3'),
                title: '爱在西元前',
                artist: 'Jay Chou',
                artists: ['Jay Chou'],
                artistIds: [computeArtistId('Jay Chou')],
                album: '范特西',
                genre: 'Pop',
                size: 1000,
                extraInfo: {},
            },
            {
                id: 'm5',
                path: path.join(musicDir, 'broken/bad.mp3'),
                title: 'Broken Track',
                artist: '',
                artists: [],
                artistIds: [],
                album: '',
                genre: '',
                size: 1000,
                metaIssues: ['missing_artist'],
                extraInfo: {},
            },
        ])
        await util.rebuildFromLibrary()
        const beforeMerge = await util.getArtists()
        expect(beforeMerge.some(a => a.name === 'Jay Chou')).toBe(true)

        const selfMerge = await util.mergeArtists({ sourceIdOrName: '周杰伦', targetIdOrName: '周杰伦' })
        expect(selfMerge.status).toBe(false)

        const merged = await util.mergeArtists({ sourceIdOrName: 'Jay Chou', targetIdOrName: '周杰伦' })
        expect(merged.status).toBe(true)
        expect(merged.target?.aliases).toContain('Jay Chou')
        expect(merged.target?.songCount).toBe(2)

        const afterMerge = await util.getArtists()
        expect(afterMerge.some(a => a.name === 'Jay Chou')).toBe(false)

        const abnormal = await util.getAbnormalTracks()
        expect(abnormal.total).toBeGreaterThanOrEqual(1)
        expect(abnormal.items.some(t => t.id === 'm5')).toBe(true)
    })
})
