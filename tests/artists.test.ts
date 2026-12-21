import assert from 'assert'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import {
    computeArtistId,
    parseArtistMetadata,
    sanitizeTagText,
    splitArtistNames,
} from '../src/utils/artistParser'
import type { Music } from '../src/types/Music'

const runTest = async (name: string, fn: () => void | Promise<void>) => {
    await fn()
    console.log(`PASS: ${name}`)
}

const main = async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-artists-test-'))
    const configDir = path.join(tmpRoot, 'config')
    const musicDir = path.join(tmpRoot, 'music')
    await fs.mkdir(musicDir, { recursive: true })

    process.env.NODE_ENV = 'test'
    process.env.MUSIC_SERVER_CONFIG_DIR = configDir
    process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

    const { resolveAlbumArtistSummary } = require('../src/utils/album') as typeof import('../src/utils/album')
    const { ArtistsUtil } = require('../src/utils/artists') as typeof import('../src/utils/artists')
    const { libraryModel } = require('../src/model/libraryModel') as typeof import('../src/model/libraryModel')
    const { albumModel } = require('../src/model/albumModel') as typeof import('../src/model/albumModel')
    const { COVER_DIR } = require('../src/utils/path') as typeof import('../src/utils/path')

    try {
        await runTest('sanitizeTagText: repairs GBK/GB18030 Latin-1 mojibake and strips control chars', () => {
            // GBK bytes for "周杰伦" = D6 DC BD DC C2 D7 -> interpreted as Latin-1
            const gbkMojibake = Buffer.from([0xD6, 0xDC, 0xBD, 0xDC, 0xC2, 0xD7]).toString('latin1')
            const repaired = sanitizeTagText(`${gbkMojibake}\u0000  `)
            assert.strictEqual(repaired.value, '周杰伦')
            assert.strictEqual(repaired.repaired, true)
            assert.strictEqual(repaired.suspicious, false)

            // GBK bytes for "林俊杰" = C1 D6 BF A1 BD DC
            const jjMojibake = Buffer.from([0xC1, 0xD6, 0xBF, 0xA1, 0xBD, 0xDC]).toString('latin1')
            const jjRepaired = sanitizeTagText(jjMojibake)
            assert.strictEqual(jjRepaired.value, '林俊杰')
            assert.strictEqual(jjRepaired.repaired, true)
        })

        await runTest('sanitizeTagText: preserves valid European diacritics and flags replacement chars', () => {
            for (const name of ['Céline Dion', 'Björk', 'Sigur Rós', 'Tiësto']) {
                const res = sanitizeTagText(name)
                assert.strictEqual(res.value, name)
                assert.strictEqual(res.repaired, false)
                assert.strictEqual(res.suspicious, false)
            }

            const broken = sanitizeTagText('未知\uFFFD\uFFFD')
            assert.strictEqual(broken.suspicious, true)
        })

        await runTest('splitArtistNames: splits collaborations while protecting whitelisted bands', () => {
            assert.deepStrictEqual(splitArtistNames('周杰伦/费玉清'), ['周杰伦', '费玉清'])
            assert.deepStrictEqual(splitArtistNames('周杰伦 feat. 梁心颐'), ['周杰伦', '梁心颐'])
            assert.deepStrictEqual(splitArtistNames('周杰伦 (ft. 袁咏琳)'), ['周杰伦', '袁咏琳'])
            assert.deepStrictEqual(splitArtistNames('陈奕迅、王菲'), ['陈奕迅', '王菲'])
            assert.deepStrictEqual(splitArtistNames('Daft Punk & Pharrell Williams'), ['Daft Punk', 'Pharrell Williams'])

            // Whitelist protection
            assert.deepStrictEqual(splitArtistNames('AC/DC'), ['AC/DC'])
            assert.deepStrictEqual(splitArtistNames('Simon & Garfunkel'), ['Simon & Garfunkel'])
            assert.deepStrictEqual(splitArtistNames('AC/DC feat. Slash'), ['AC/DC', 'Slash'])
            assert.deepStrictEqual(splitArtistNames('Earth, Wind & Fire'), ['Earth, Wind & Fire'])
            assert.deepStrictEqual(splitArtistNames('Florence + The Machine'), ['Florence + The Machine'])
        })

        await runTest('parseArtistMetadata: handles compilations, unknown, aliases, and suspicious mojibake', () => {
            const comp = parseArtistMetadata({ artist: '周杰伦', albumArtist: 'Various Artists' })
            assert.strictEqual(comp.isCompilation, true)
            assert.strictEqual(comp.albumArtistName, '群星')
            assert.deepStrictEqual(comp.artistNames, ['周杰伦'])

            const vaOnly = parseArtistMetadata({ artist: 'V.A.' })
            assert.strictEqual(vaOnly.isCompilation, true)
            assert.strictEqual(vaOnly.displayArtist, '群星')
            assert.deepStrictEqual(vaOnly.artistNames, [])

            const aliases = new Map<string, string>([['jay chou', '周杰伦']])
            const aliased = parseArtistMetadata({ artist: 'Jay Chou / 费玉清' }, { aliases })
            assert.deepStrictEqual(aliased.artistNames, ['周杰伦', '费玉清'])

            const bad = parseArtistMetadata({ artist: '\uFFFD\uFFFD\uFFFD' })
            assert.deepStrictEqual(bad.artistNames, [])
            assert.ok(bad.metaIssues.includes('mojibake_artist'))
        })

        await runTest('resolveAlbumArtistSummary: detects compilation when >= 3 primary artists have no majority', () => {
            const makeTrack = (id: string, artist: string, albumArtist?: string): Music => ({
                id,
                path: `/music/ost/${id}.mp3`,
                title: `Song ${id}`,
                artist,
                artists: splitArtistNames(artist),
                artistIds: splitArtistNames(artist).map(computeArtistId),
                ...(albumArtist ? { albumArtist } : {}),
                album: 'OST 2026',
                genre: 'Pop',
                size: 1000,
                extraInfo: {},
            })

            const ost = resolveAlbumArtistSummary([
                makeTrack('1', '周杰伦'),
                makeTrack('2', '林俊杰'),
                makeTrack('3', '陈奕迅'),
                makeTrack('4', '王菲'),
            ])
            assert.strictEqual(ost.isCompilation, true)
            assert.strictEqual(ost.artist, '群星')
            assert.deepStrictEqual(ost.artistIds, [])

            const soloWithGuest = resolveAlbumArtistSummary([
                makeTrack('1', '周杰伦'),
                makeTrack('2', '周杰伦/费玉清'),
                makeTrack('3', '周杰伦 feat. 梁心颐'),
                makeTrack('4', '林俊杰'),
            ])
            assert.strictEqual(soloWithGuest.isCompilation, false)
            assert.strictEqual(soloWithGuest.artist, '周杰伦')
            assert.deepStrictEqual(soloWithGuest.artistIds, [computeArtistId('周杰伦')])
        })

        await runTest('ArtistsUtil.rebuildFromLibrary: splits collabs, prunes orphans, uses local & album fallback covers', async () => {
            const artistsDir = path.join(tmpRoot, 'artists_rebuild')
            const uploadDir = path.join(tmpRoot, 'upload_rebuild')
            await fs.mkdir(artistsDir, { recursive: true })
            await fs.mkdir(uploadDir, { recursive: true })
            await fs.mkdir(COVER_DIR, { recursive: true })

            // Create album cover file for album1
            const album1Id = '11111111111111111111111111111111'
            const album1CoverPath = path.join(COVER_DIR, `${album1Id}.jpg`)
            await fs.writeFile(album1CoverPath, Buffer.from('fake-album1-jpg'))

            // Create local artist.jpg for 林俊杰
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

            // Insert a ghost/orphan artist first to verify rebuild prunes it
            util.insertArtist({ name: 'GhostArtist' })
            assert.strictEqual((await util.getArtists()).some(a => a.name === 'GhostArtist'), true)

            const dirArtistCovers = new Map<string, string>([[jjParentDir, jjLocalArtistCover]])
            const stats = await util.rebuildFromLibrary({ dirArtistCovers })
            assert.strictEqual(stats.total, 3) // 周杰伦, 费玉清, 林俊杰 (群星 excluded, GhostArtist pruned)

            const allArtists = await util.getArtists()
            const names = allArtists.map(a => a.name).sort()
            assert.deepStrictEqual(names, ['周杰伦', '林俊杰', '费玉清'])

            const jay = allArtists.find(a => a.name === '周杰伦')!
            assert.strictEqual(jay.isAlbumArtist, true)
            assert.strictEqual(jay.albumCount, 1)
            assert.strictEqual(jay.songCount, 1)
            assert.strictEqual(jay.coverSource, 'album_fallback')
            assert.strictEqual(jay.cover, `album_${album1Id}.jpg`)

            // Verify album fallback cover stream resolves cleanly
            const fallbackStream = await util.getCover(jay.cover)
            assert.ok(fallbackStream, 'expected fallback album cover stream')
            fallbackStream.destroy()

            // Verify 费玉清 is NOT an album artist (only featured/collab)
            const fei = allArtists.find(a => a.name === '费玉清')!
            assert.strictEqual(fei.isAlbumArtist, false)
            assert.strictEqual(fei.songCount, 1)

            // Verify albumArtistsOnly filter hides 费玉清
            const albumArtistsOnly = await util.getArtists({ albumArtistsOnly: true })
            assert.deepStrictEqual(albumArtistsOnly.map(a => a.name).sort(), ['周杰伦', '林俊杰'])

            // Verify 林俊杰 picked up local artist.jpg
            const jj = allArtists.find(a => a.name === '林俊杰')!
            assert.strictEqual(jj.coverSource, 'local')
            assert.ok(jj.cover && !jj.cover.startsWith('album_'))

            // Phase 2: getArtistDetail separates owned albums vs appearedSongs
            const jayDetail = await util.getArtistDetail(jay.artistId)
            assert.ok(jayDetail)
            assert.strictEqual(jayDetail.albums.length, 1)
            assert.strictEqual(jayDetail.songs.length, 1)
            assert.strictEqual(jayDetail.appearedSongs.length, 0)

            const feiDetail = await util.getArtistDetail(fei.artistId)
            assert.ok(feiDetail)
            assert.strictEqual(feiDetail.albums.length, 0)
            assert.strictEqual(feiDetail.songs.length, 1)
            assert.strictEqual(feiDetail.appearedSongs.length, 1)
            assert.strictEqual(feiDetail.appearedSongs[0].title, '千里之外')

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
            assert.ok(beforeMerge.some(a => a.name === 'Jay Chou'))

            const selfMerge = await util.mergeArtists({ sourceIdOrName: '周杰伦', targetIdOrName: '周杰伦' })
            assert.strictEqual(selfMerge.status, false)

            const merged = await util.mergeArtists({ sourceIdOrName: 'Jay Chou', targetIdOrName: '周杰伦' })
            assert.strictEqual(merged.status, true)
            assert.ok(merged.target?.aliases?.includes('Jay Chou'))
            assert.strictEqual(merged.target?.songCount, 2)

            const afterMerge = await util.getArtists()
            assert.strictEqual(afterMerge.some(a => a.name === 'Jay Chou'), false)

            const abnormal = await util.getAbnormalTracks()
            assert.ok(abnormal.total >= 1)
            assert.ok(abnormal.items.some(t => t.id === 'm5'))
        })

        await runTest('artistCoverProvider: validates magic bytes and respects manual/cooldown rules', () => {
            const { detectImageExtension, artistCoverFetcher } = require('../src/utils/artistCoverProvider') as typeof import('../src/utils/artistCoverProvider')
            assert.strictEqual(detectImageExtension(Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 0, 0, 0, 0, 0, 0, 0, 0])), '.jpg')
            assert.strictEqual(detectImageExtension(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])), '.png')
            assert.strictEqual(detectImageExtension(Buffer.from('<html>error</html>')), null)

            assert.strictEqual(artistCoverFetcher.shouldFetch({
                artistId: 'a1', name: 'Test', pinyin: 'test', coverSource: 'manual', cover: 'x.jpg',
            }), false)
            assert.strictEqual(artistCoverFetcher.shouldFetch({
                artistId: 'a2', name: 'Test2', pinyin: 'test2', coverSource: 'none', coverMissAt: Date.now(),
            }, false), false)
            assert.strictEqual(artistCoverFetcher.shouldFetch({
                artistId: 'a2', name: 'Test2', pinyin: 'test2', coverSource: 'none', coverMissAt: Date.now(),
            }, true), true)
        })

        await runTest('stats: attributes multi-artist collaborations to each split artist', () => {
            const { computeTopStats } = require('../src/utils/stats') as typeof import('../src/utils/stats')
            const musicMap = new Map<string, Music>([
                ['m1', {
                    id: 'm1',
                    path: '/m1.mp3',
                    title: '千里之外',
                    artist: '周杰伦 / 费玉清',
                    artists: ['周杰伦', '费玉清'],
                    album: '依然范特西',
                    genre: 'Pop',
                    size: 100,
                    extraInfo: {},
                }],
            ])
            const top = computeTopStats([
                {
                    id: 'e1',
                    userId: 'u1',
                    clientEventId: 'c1',
                    musicId: 'm1',
                    startedAt: 1000,
                    endedAt: 181000,
                    timezoneOffsetMin: -480,
                    playedMs: 180000,
                    trackDurationMs: 200000,
                    completionRate: 0.9,
                    localDate: '2026-12-20',
                    localHour: 20,
                    localWeekday: 0,
                    isEffectivePlay: true,
                    isQuickSkip: false,
                    endReason: 'completed',
                    sourceType: 'artist',
                    clientType: 'web',
                    isOfflinePlay: false,
                    createdAt: 181000,
                },
            ], musicMap, 'artists', 10)
            assert.strictEqual(top.length, 2)
            assert.deepStrictEqual(top.map(t => (t as any).artist).sort(), ['周杰伦', '费玉清'])
        })

        await runTest('splits CJK-adjacent ampersands without breaking English bands', () => {
            assert.deepStrictEqual(splitArtistNames('周杰伦&袁咏琳&邱凯伟'), ['周杰伦', '袁咏琳', '邱凯伟'])
            assert.deepStrictEqual(splitArtistNames('周杰伦&张惠妹'), ['周杰伦', '张惠妹'])
            assert.deepStrictEqual(splitArtistNames('周杰伦&A-Lin'), ['周杰伦', 'A-Lin'])
            assert.deepStrictEqual(splitArtistNames('R&B'), ['R&B'])
            assert.deepStrictEqual(splitArtistNames('Simon & Garfunkel'), ['Simon & Garfunkel'])
        })

        console.log('\nALL ARTISTS TESTS PASSED')
    } finally {
        libraryModel.stopAutocompaction()
        albumModel.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    }
}

main().catch(err => {
    console.error(err)
    process.exit(1)
})
