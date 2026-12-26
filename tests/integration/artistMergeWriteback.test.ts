import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import ID3 from 'node-id3'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Minimal valid MP3 frame (MPEG1 Layer3 128kbps 44.1kHz stereo, 417 bytes)
const makeMinimalMp3Buffer = (seed: number): Buffer => {
    const frame = Buffer.alloc(417, 0)
    frame[0] = 0xff
    frame[1] = 0xfb
    frame[2] = 0x90
    frame[3] = 0x00
    frame[10] = seed & 0xff
    return frame
}

describe('artist merge file metadata writeback integration', () => {
    let tmpRoot: string
    let configDir: string
    let musicDir: string
    let ArtistsUtil: typeof import('../../src/utils/artists').ArtistsUtil
    let libraryModel: typeof import('../../src/model/libraryModel').libraryModel
    let albumModel: typeof import('../../src/model/albumModel').albumModel
    let playlistModel: typeof import('../../src/model/playlistModel').playlistModel
    let albumController: typeof import('../../src/controller/album').album
    let getMusicData: typeof import('../../src/utils/music').getMusicData

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-merge-wb-'))
        configDir = path.join(tmpRoot, 'config')
        musicDir = path.join(tmpRoot, 'music')
        await fs.mkdir(musicDir, { recursive: true })

        process.env.NODE_ENV = 'test'
        process.env.MUSIC_SERVER_CONFIG_DIR = configDir
        process.env.MUSIC_SERVER_MUSIC_DIR = musicDir

        ;({ ArtistsUtil } = await import('../../src/utils/artists'))
        ;({ libraryModel } = await import('../../src/model/libraryModel'))
        ;({ albumModel } = await import('../../src/model/albumModel'))
        ;({ playlistModel } = await import('../../src/model/playlistModel'))
        ;({ album: albumController } = await import('../../src/controller/album'))
        ;({ getMusicData } = await import('../../src/utils/music'))
    })

    afterAll(async () => {
        libraryModel?.stopAutocompaction()
        albumModel?.stopAutocompaction()
        playlistModel?.stopAutocompaction()
        await fs.rm(tmpRoot, { recursive: true, force: true }).catch(() => {})
    })

    it('writes merged artist back to audio files, cascades IDs, and survives clean rebuild', async () => {
        const artistsDir = path.join(tmpRoot, 'artists')
        const uploadDir = path.join(tmpRoot, 'upload')
        await fs.mkdir(artistsDir, { recursive: true })
        await fs.mkdir(uploadDir, { recursive: true })

        const targetTrackPath = path.join(musicDir, 'qilixiang.mp3')
        const sourceSoloPath = path.join(musicDir, 'yequ.mp3')
        const sourceCollabPath = path.join(musicDir, 'qianli.mp3')

        await fs.writeFile(targetTrackPath, makeMinimalMp3Buffer(1))
        await fs.writeFile(sourceSoloPath, makeMinimalMp3Buffer(2))
        await fs.writeFile(sourceCollabPath, makeMinimalMp3Buffer(3))

        ID3.write({ title: '七里香', artist: '周杰伦', performerInfo: '周杰伦', album: '七里香' }, targetTrackPath)
        ID3.write({ title: '夜曲', artist: 'Jay Chou', performerInfo: 'Jay Chou', album: '十一月的萧邦' }, sourceSoloPath)
        ID3.write({ title: '千里之外', artist: 'Jay Chou / 费玉清', performerInfo: 'Jay Chou', album: '依然范特西' }, sourceCollabPath)

        const t1 = await getMusicData(targetTrackPath, { extractCover: false })
        const t2 = await getMusicData(sourceSoloPath, { extractCover: false })
        const t3 = await getMusicData(sourceCollabPath, { extractCover: false })

        await libraryModel.bulkUpsert([t1, t2, t3])
        await albumController.updateAlbumBy({ music: t1, skipCoverExtract: true })
        await albumController.updateAlbumBy({ music: t2, skipCoverExtract: true })
        await albumController.updateAlbumBy({ music: t3, skipCoverExtract: true })

        const playlist = await playlistModel.createPlaylist({
            title: 'Favorites',
            musicIds: [t2.id],
        })

        const util = new ArtistsUtil({ artistsDir, uploadTmpDir: uploadDir })
        await util.rebuildFromLibrary()

        const merged = await util.mergeArtists({
            sourceIdOrName: 'Jay Chou',
            targetIdOrName: '周杰伦',
        })

        expect(merged.status).toBe(true)
        expect(merged.target?.name).toBe('周杰伦')
        expect(merged.writeback).toEqual({
            total: 2,
            updated: 2,
            skipped: 0,
            failed: 0,
        })

        // 1. Verify audio files on disk are actually rewritten (no aliases needed on clean re-parse)
        const rawSoloTags = ID3.read(sourceSoloPath)
        const rawCollabTags = ID3.read(sourceCollabPath)
        expect(rawSoloTags.artist).toBe('周杰伦')
        expect(rawSoloTags.performerInfo).toBe('周杰伦')
        expect(rawCollabTags.artist).toBe('周杰伦 / 费玉清')
        expect(rawCollabTags.performerInfo).toBe('周杰伦')

        const reparsedSolo = await getMusicData(sourceSoloPath, { extractCover: false })
        const reparsedCollab = await getMusicData(sourceCollabPath, { extractCover: false })
        expect(reparsedSolo.artist).toBe('周杰伦')
        expect(reparsedSolo.albumArtist).toBe('周杰伦')
        expect(reparsedCollab.artists).toEqual(['周杰伦', '费玉清'])
        expect(reparsedCollab.albumArtist).toBe('周杰伦')

        // 2. Verify playlist cascaded to the new file MD5 ID
        const updatedPlaylist = await playlistModel.getPlaylist(playlist.id)
        expect(updatedPlaylist?.musicIds).toContain(reparsedSolo.id)
        expect(updatedPlaylist?.musicIds).not.toContain(t2.id)

        // 3. Simulate clean rebuild from fresh ArtistsUtil with zero overrides
        const freshArtistsDir = path.join(tmpRoot, 'artists_clean')
        await fs.mkdir(freshArtistsDir, { recursive: true })
        const freshUtil = new ArtistsUtil({ artistsDir: freshArtistsDir, uploadTmpDir: uploadDir })
        await freshUtil.rebuildFromLibrary()
        const freshArtists = await freshUtil.getArtists()
        expect(freshArtists.map(a => a.name)).not.toContain('Jay Chou')
        const jay = freshArtists.find(a => a.name === '周杰伦')
        expect(jay?.songCount).toBe(3)
    })

    it('rejects concurrent merge_artists task with busy and ETA estimate', async () => {
        const { LibraryTaskExecutor } = await import('../../src/controller/libraryTasks')
        let releaseMerge!: () => void
        const gate = new Promise<void>(resolve => {
            releaseMerge = resolve
        })

        const executor = new LibraryTaskExecutor({
            artistUtil: {
                rebuildFromLibrary: async () => ({ total: 0, pruned: 0 }),
                getArtists: async () => [],
                mergeArtists: async ({ onProgress }) => {
                    onProgress?.({ phase: 'writeback', done: 2, total: 10 })
                    await gate
                    return {
                        status: true,
                        target: { artistId: 't1', name: '周杰伦', pinyin: 'zhoujielun' },
                        writeback: { total: 10, updated: 10, skipped: 0, failed: 0 },
                    }
                },
            },
        })

        const first = executor.start('merge_artists', {
            trigger: 'user',
            mergeConfig: {
                source: 'Jay',
                target: '周杰伦',
                sourceName: 'Jay Chou',
                targetName: '周杰伦',
                writeFileMeta: true,
            },
        })
        expect(first.ok).toBe(true)

        const second = executor.start('merge_artists', {
            trigger: 'user',
            mergeConfig: { source: 'A', target: 'B', writeFileMeta: true },
        })
        expect(second.ok).toBe(false)
        if ('error' in second) {
            expect(second.error).toBe('busy')
            expect(second.current.kind).toBe('merge_artists')
            expect(second.current.summary?.sourceName).toBe('Jay Chou')
            expect(second.estimatedRemainingMs).toBeGreaterThanOrEqual(1000)
            expect(second.estimatedRemainingSeconds).toBeGreaterThanOrEqual(1)
        }

        releaseMerge()
        if (!('error' in first)) {
            const finished = await first.done
            expect(finished.state).toBe('done')
        }
    })
})
