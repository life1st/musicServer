import fs from 'fs/promises'
import os from 'os'
import path from 'path'
import ID3 from 'node-id3'
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
    deleteCachedLyric,
    extractEmbeddedLyric,
    readCachedLyric,
    readSidecarLyric,
    writeCachedLyric,
} from '../../src/utils/lyrics'
import type { Music } from '../../src/types/Music'

describe('lyrics IO integration', () => {
    let tmpRoot: string
    let musicDir: string
    let lrcDir: string
    let opts: { musicDir: string; lrcDir: string }

    beforeAll(async () => {
        tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'musicserver-lyrics-io-'))
        musicDir = path.join(tmpRoot, 'music')
        lrcDir = path.join(tmpRoot, 'config', 'lrc')
        opts = { musicDir, lrcDir }
    })

    afterAll(async () => {
        await fs.rm(tmpRoot, { recursive: true, force: true })
    })

    it('writes, reads, and deletes cached lyrics', async () => {
        const audioPath = path.join(musicDir, '周杰伦/魔杰座/稻香.mp3')
        expect(await readCachedLyric(audioPath, opts)).toBeNull()
        expect(await writeCachedLyric(audioPath, '   ', opts)).toBeNull()

        const savedPath = await writeCachedLyric(audioPath, '[00:01.00]还记得你说家', opts)
        expect(savedPath).toBe(path.join(lrcDir, '周杰伦/魔杰座/稻香.lrc'))
        expect(await readCachedLyric(audioPath, opts)).toBe('[00:01.00]还记得你说家')
        expect(await deleteCachedLyric(audioPath, opts)).toBe(true)
        expect(await deleteCachedLyric(audioPath, opts)).toBe(false)
        expect(await readCachedLyric(audioPath, opts)).toBeNull()
    })

    it('reads sidecar .lrc and .LRC lyrics', async () => {
        const sidecarDir = path.join(musicDir, 'SidecarTest')
        await fs.mkdir(sidecarDir, { recursive: true })
        const songA = path.join(sidecarDir, 'SongA.mp3')
        const songB = path.join(sidecarDir, 'SongB.mp3')
        await fs.writeFile(path.join(sidecarDir, 'SongA.lrc'), '[00:01.00]Exact sidecar', 'utf-8')
        await fs.writeFile(path.join(sidecarDir, 'SongB.LRC'), '[00:02.00]Uppercase sidecar', 'utf-8')

        expect(await readSidecarLyric(songA)).toBe('[00:01.00]Exact sidecar')
        expect(await readSidecarLyric(songB)).toBe('[00:02.00]Uppercase sidecar')
        expect(await readSidecarLyric(path.join(sidecarDir, 'Missing.mp3'))).toBeNull()
    })

    it('extracts embedded USLT synced, USLT plain, and SYLT lyrics', async () => {
        const embDir = path.join(musicDir, 'Embedded')
        await fs.mkdir(embDir, { recursive: true })
        const dummyFrame = Buffer.alloc(128, 0)

        const syncedUsltPath = path.join(embDir, 'uslt-synced.mp3')
        const syncedBuf = ID3.write(
            {
                title: 'Synced USLT',
                unsynchronisedLyrics: {
                    language: 'eng',
                    text: '[00:01.00]Embedded synced line',
                },
            },
            dummyFrame,
        )
        await fs.writeFile(syncedUsltPath, syncedBuf)
        const syncedMusic: Music = {
            id: '1',
            path: syncedUsltPath,
            title: 'Synced USLT',
            artist: 'Tester',
            album: '',
            genre: '',
            size: syncedBuf.length,
            extraInfo: {},
        }
        expect(await extractEmbeddedLyric(syncedMusic)).toBe('[00:01.00]Embedded synced line')

        const plainUsltPath = path.join(embDir, 'uslt-plain.mp3')
        const plainBuf = ID3.write(
            {
                title: 'Plain USLT',
                unsynchronisedLyrics: {
                    language: 'eng',
                    text: 'Line one\nLine two',
                },
            },
            dummyFrame,
        )
        await fs.writeFile(plainUsltPath, plainBuf)
        const plainMusic: Music = {
            id: '2',
            path: plainUsltPath,
            title: 'Plain USLT',
            artist: 'Tester',
            album: '',
            genre: '',
            size: plainBuf.length,
            extraInfo: {},
        }
        expect(await extractEmbeddedLyric(plainMusic)).toBe('Line one\nLine two')

        const syltPath = path.join(embDir, 'sylt.mp3')
        const syltBuf = ID3.write(
            {
                title: 'SYLT Track',
                synchronisedLyrics: [
                    {
                        language: 'eng',
                        timeStampFormat: 2,
                        contentType: 1,
                        synchronisedText: [
                            { text: 'First beat', timeStamp: 500 },
                            { text: 'Second beat', timeStamp: 2500 },
                        ],
                    },
                ],
            },
            dummyFrame,
        )
        await fs.writeFile(syltPath, syltBuf)
        const syltMusic: Music = {
            id: '3',
            path: syltPath,
            title: 'SYLT Track',
            artist: 'Tester',
            album: '',
            genre: '',
            size: syltBuf.length,
            extraInfo: {},
        }
        expect(await extractEmbeddedLyric(syltMusic)).toBe('[00:00.50]First beat\n[00:02.50]Second beat')
    })

    it('extracts embedded ID3v2 lyric via header slice without full file load', async () => {
        const bigPath = path.join(musicDir, 'big-uslt.mp3')
        const tagBuf = ID3.write(
            {
                title: 'Header Test',
                unsynchronisedLyrics: { language: 'eng', text: '[00:01.00]Slice works' },
            },
            Buffer.alloc(16, 0),
        )
        const fullBuf = Buffer.concat([tagBuf, Buffer.alloc(1024 * 1024, 0)])
        await fs.writeFile(bigPath, fullBuf)
        const lyric = await extractEmbeddedLyric({
            id: 'big-1',
            path: bigPath,
            title: 'Header Test',
            artist: 'Tester',
            album: '',
            genre: '',
            size: fullBuf.length,
            extraInfo: {},
        })
        expect(lyric).toBe('[00:01.00]Slice works')
    })
})
