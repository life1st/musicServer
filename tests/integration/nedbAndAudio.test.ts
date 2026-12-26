import { execFile } from 'child_process'
import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { buildFfmpegMetadataArgs, updateMusicID3 } from '../../src/utils/file'
import { getMusicData } from '../../src/utils/music'
import { extractEmbeddedLyric } from '../../src/utils/lyrics/localSource'

const execFileAsync = promisify(execFile)

describe('NeDB persistence and audio metadata integration', () => {
    let tmpRoot: string
    let musicDir: string
    let LibraryModel: typeof import('../../src/model/libraryModel').LibraryModel
    let AlbumModel: typeof import('../../src/model/albumModel').AlbumModel
    let PlaylistModel: typeof import('../../src/model/playlistModel').PlaylistModel

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-nedb-audio-'))
        const configDir = path.join(tmpRoot, 'config')
        musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        ;({ LibraryModel } = await import('../../src/model/libraryModel'))
        ;({ AlbumModel } = await import('../../src/model/albumModel'))
        ;({ PlaylistModel } = await import('../../src/model/playlistModel'))
    })

    afterAll(async () => {
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('music-metadata parses FLAC Vorbis tags and embedded lyrics via getMusicData', async () => {
        const encodeVorbisString = (str: string) => {
            const buf = Buffer.from(str, 'utf-8')
            const len = Buffer.alloc(4)
            len.writeUInt32LE(buf.length, 0)
            return Buffer.concat([len, buf])
        }
        const comments = [
            'TITLE=FLAC Song',
            'ARTIST=FLAC Artist',
            'ALBUM=FLAC Album',
            'DATE=2025',
            'TRACKNUMBER=3',
            'LYRICS=[00:02.00]FLAC lyric line',
        ]
        const commentCount = Buffer.alloc(4)
        commentCount.writeUInt32LE(comments.length, 0)
        const vorbisBody = Buffer.concat([
            encodeVorbisString('musicServerTest'),
            commentCount,
            ...comments.map(encodeVorbisString),
        ])
        const streamInfoHeader = Buffer.from([0x00, 0x00, 0x00, 0x22])
        const streamInfoBody = Buffer.alloc(34, 0)
        streamInfoBody[10] = 0x0a
        streamInfoBody[11] = 0xc4
        streamInfoBody[12] = 0x42
        streamInfoBody[13] = 0xf0

        const LAST_METADATA_BLOCK_FLAG = 0x80
        const VORBIS_COMMENT_BLOCK_TYPE = 4
        const vorbisHeader = Buffer.alloc(4)
        vorbisHeader[0] = LAST_METADATA_BLOCK_FLAG | VORBIS_COMMENT_BLOCK_TYPE
        vorbisHeader[1] = (vorbisBody.length >>> 16) & 0xff
        vorbisHeader[2] = (vorbisBody.length >>> 8) & 0xff
        vorbisHeader[3] = vorbisBody.length & 0xff

        const flacBuf = Buffer.concat([
            Buffer.from('fLaC', 'ascii'),
            streamInfoHeader,
            streamInfoBody,
            vorbisHeader,
            vorbisBody,
        ])
        const flacPath = path.join(musicDir, 'sample.flac')
        await fs.writeFile(flacPath, flacBuf)

        const meta = await getMusicData(flacPath)
        expect(meta.title).toBe('FLAC Song')
        expect(meta.artist).toBe('FLAC Artist')
        expect(meta.album).toBe('FLAC Album')
        expect(meta.year).toBe('2025')
        expect(meta.trackNumber).toBe('3')
        const embeddedLyric = await extractEmbeddedLyric(meta)
        expect(embeddedLyric).toBe('[00:02.00]FLAC lyric line')
    })

    it('@seald-io/nedb persists JSONL data and reloads updates/deletes cleanly', async () => {
        const nedbDir = path.join(tmpRoot, 'nedb_persist_test')
        await fs.mkdir(nedbDir, { recursive: true })

        const libLines = [
            JSON.stringify({ _id: 'row1', id: 'm-keep', path: '/music/keep.mp3', title: 'Old Title', artist: 'Jay', album: 'A', genre: 'Pop', size: 100, keyword: 'old title jay', extraInfo: {} }),
            JSON.stringify({ _id: 'row1', id: 'm-keep', path: '/music/keep.mp3', title: 'New Title', artist: 'Jay', album: 'A', genre: 'Pop', size: 200, keyword: 'new title jay', extraInfo: {} }),
            JSON.stringify({ _id: 'row2', id: 'm-del', path: '/music/del.mp3', title: 'Deleted Song', artist: 'X', album: 'B', genre: 'Rock', size: 50, keyword: 'deleted', extraInfo: {} }),
            JSON.stringify({ _id: 'row2', $$deleted: true }),
        ]
        await fs.writeFile(path.join(nedbDir, 'libraryModel'), libLines.join('\n') + '\n', 'utf-8')
        await fs.writeFile(
            path.join(nedbDir, 'albumModel'),
            JSON.stringify({ _id: 'a1', albumId: 'alb-m', name: 'Existing Album', artist: 'Jay', musicIds: ['m-keep'] }) + '\n',
            'utf-8',
        )
        await fs.writeFile(
            path.join(nedbDir, 'playlistModel'),
            JSON.stringify({ _id: 'p1', id: 'pl-m', title: 'Existing PL', createTime: '2025-01-01', updateTime: '2025-01-01', musicIds: ['m-keep'] }) + '\n',
            'utf-8',
        )

        const lib1 = new LibraryModel(nedbDir)
        const alb1 = new AlbumModel(nedbDir)
        const pl1 = new PlaylistModel(nedbDir)
        try {
            const kept = await lib1.getMusic('m-keep')
            expect(kept?.title).toBe('New Title')
            expect(kept?.size).toBe(200)
            expect(await lib1.getMusic('m-del')).toBeNull()
            expect((await alb1.getAlbum('alb-m'))?.name).toBe('Existing Album')
            expect((await pl1.getPlaylist('pl-m'))?.title).toBe('Existing PL')

            await lib1.updateMusic({
                id: 'm-added',
                path: '/music/added.mp3',
                title: 'Added Track',
                artist: 'Jay',
                album: 'A',
                genre: 'Pop',
                size: 300,
                extraInfo: {},
            })
            const lib2 = new LibraryModel(nedbDir)
            try {
                const reloaded = await lib2.getMusic('m-added')
                expect(reloaded?.title).toBe('Added Track')
                expect(await lib2.getMusicBy({ path: '/music/added.mp3' })).toHaveLength(1)
            } finally {
                lib2.stopAutocompaction()
            }
        } finally {
            lib1.stopAutocompaction()
            alb1.stopAutocompaction()
            pl1.stopAutocompaction()
        }
    })

    it('updateMusicID3 builds non-MP3 ffmpeg writeback args and round-trips (.mp4, .flac, .wav)', async () => {
        const mp4Args = buildFfmpegMetadataArgs('/music/a.mp4', '/music/.a.tmp.mp4', {
            title: '中国话',
            artist: 'S.H.E',
            album: 'Play',
            year: '2007',
            genre: 'Pop',
            trackNumber: '1',
        })
        expect(mp4Args).toContain('-movflags')
        expect(mp4Args).toContain('+faststart')
        expect(mp4Args).toContain('title=中国话')
        expect(mp4Args).toContain('artist=S.H.E')
        expect(mp4Args).toContain('album=Play')
        expect(mp4Args).toContain('date=2007')

        let hasFfmpeg = false
        try {
            await execFileAsync('ffmpeg', ['-version'], { timeout: 5000 })
            hasFfmpeg = true
        } catch {
            hasFfmpeg = false
        }

        if (hasFfmpeg) {
            const tagDir = path.join(tmpRoot, 'non_mp3_tags')
            await fs.mkdir(tagDir, { recursive: true })

            const fixtures: Array<{ ext: string; genArgs: string[] }> = [
                { ext: '.mp4', genArgs: ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.2', '-c:a', 'aac'] },
                { ext: '.flac', genArgs: ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.2', '-c:a', 'flac'] },
                { ext: '.wav', genArgs: ['-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono', '-t', '0.2', '-c:a', 'pcm_s16le'] },
            ]

            for (const fx of fixtures) {
                const filePath = path.join(tagDir, `sample${fx.ext}`)
                await execFileAsync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...fx.genArgs, filePath])
                const ok = await updateMusicID3(filePath, {
                    title: '中国话',
                    artist: 'S.H.E',
                    album: 'Play',
                    year: '2007',
                    genre: 'Pop',
                })
                expect(ok).toBe(true)
                const parsed = await getMusicData(filePath, { extractCover: false })
                expect(parsed.title).toBe('中国话')
                expect(parsed.artist).toBe('S.H.E')
                expect(parsed.album).toBe('Play')
            }
        }
    })
})
