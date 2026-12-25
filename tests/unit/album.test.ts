import { describe, it, expect } from 'vitest'
import type { Music } from '../../src/types/Music'
import { COMPILATION_DISPLAY_NAME } from '../../src/utils/artistParser'
import {
    genAlbumInfo,
    getAlbumId,
    resolveAlbumArtistSummary,
} from '../../src/utils/album'

const MUSIC_ROOT = '/library/music'

function makeTrack(overrides: Partial<Music> = {}): Music {
    return {
        id: 't1',
        path: `${MUSIC_ROOT}/Jay/Fantasy/01.mp3`,
        title: 'Track',
        artist: 'Jay',
        album: 'Fantasy',
        genre: 'Pop',
        year: '2001',
        size: 1000,
        extraInfo: {},
        ...overrides,
    }
}

describe('album utils', () => {
    describe('getAlbumId', () => {
        it('returns deterministic md5 hash per directory relative to musicDir', () => {
            const idA = getAlbumId(makeTrack({ path: `${MUSIC_ROOT}/Jay/Fantasy/01.mp3` }), MUSIC_ROOT)
            const idB = getAlbumId(makeTrack({ path: `${MUSIC_ROOT}/Jay/Fantasy/02.mp3` }), MUSIC_ROOT)
            const idC = getAlbumId(makeTrack({ path: `${MUSIC_ROOT}/Jay/YeHuiMei/01.mp3` }), MUSIC_ROOT)
            expect(idA).toMatch(/^[a-f0-9]{32}$/)
            expect(idA).toBe(idB)
            expect(idA).not.toBe(idC)
        })

        it('handles tracks directly inside musicDir using root key', () => {
            const rootA = getAlbumId(makeTrack({ path: `${MUSIC_ROOT}/a.mp3` }), MUSIC_ROOT)
            const rootB = getAlbumId(makeTrack({ path: `${MUSIC_ROOT}/b.mp3` }), MUSIC_ROOT)
            expect(rootA).toBe(rootB)
        })
    })

    describe('genAlbumInfo', () => {
        it('uses track metadata and prefers albumArtistIds over artistIds', () => {
            const info = genAlbumInfo(
                makeTrack({
                    id: 't99',
                    album: 'Fantasy',
                    artist: 'Jay feat. Friend',
                    albumArtist: 'Jay',
                    artistIds: ['id-jay', 'id-friend'],
                    albumArtistIds: ['id-jay'],
                    year: '2001',
                }),
                MUSIC_ROOT
            )
            expect(info.name).toBe('Fantasy')
            expect(info.artist).toBe('Jay')
            expect(info.albumArtist).toBe('Jay')
            expect(info.artistIds).toEqual(['id-jay'])
            expect(info.musicIds).toEqual(['t99'])
            expect(info.year).toBe('2001')
            expect(info.isCompilation).toBeUndefined()
        })

        it('falls back to 未知专辑-<artist|dir|root> when album tag is missing', () => {
            const withArtist = genAlbumInfo(makeTrack({ album: '', artist: 'Eason' }), MUSIC_ROOT)
            expect(withArtist.name).toBe('未知专辑-Eason')

            const withDir = genAlbumInfo(
                makeTrack({ album: '', artist: '', path: `${MUSIC_ROOT}/SomeDir/song.mp3` }),
                MUSIC_ROOT
            )
            expect(withDir.name).toBe('未知专辑-SomeDir')

            const withRoot = genAlbumInfo(
                makeTrack({ album: '', artist: '', path: `${MUSIC_ROOT}/song.mp3` }),
                MUSIC_ROOT
            )
            expect(withRoot.name).toBe('未知专辑-root')
        })

        it('marks compilation albums with empty artistIds and COMPILATION_DISPLAY_NAME', () => {
            const info = genAlbumInfo(
                makeTrack({
                    album: 'OST',
                    artist: 'Artist A',
                    albumArtist: 'Various Artists',
                    artistIds: ['id-a'],
                }),
                MUSIC_ROOT
            )
            expect(info.isCompilation).toBe(true)
            expect(info.artist).toBe(COMPILATION_DISPLAY_NAME)
            expect(info.artistIds).toBeUndefined()
        })
    })

    describe('resolveAlbumArtistSummary', () => {
        it('returns empty summary for empty track list', () => {
            expect(resolveAlbumArtistSummary([])).toEqual({
                artist: '',
                artistIds: [],
                isCompilation: false,
            })
        })

        it('resolves single artist album', () => {
            const res = resolveAlbumArtistSummary([
                makeTrack({ id: '1', artist: 'Jay', artists: ['Jay'], artistIds: ['jay-id'] }),
                makeTrack({ id: '2', artist: 'Jay', artists: ['Jay'], artistIds: ['jay-id'] }),
            ])
            expect(res).toEqual({
                artist: 'Jay',
                artistIds: ['jay-id'],
                isCompilation: false,
            })
        })

        it('prefers most frequent explicit albumArtist when present', () => {
            const res = resolveAlbumArtistSummary([
                makeTrack({
                    id: '1',
                    artist: 'A',
                    artists: ['A'],
                    artistIds: ['a'],
                    albumArtist: 'Lead',
                    albumArtistIds: ['lead-id'],
                }),
                makeTrack({
                    id: '2',
                    artist: 'B',
                    artists: ['B'],
                    artistIds: ['b'],
                    albumArtist: 'Lead',
                    albumArtistIds: ['lead-id'],
                }),
                makeTrack({
                    id: '3',
                    artist: 'C',
                    artists: ['C'],
                    artistIds: ['c'],
                    albumArtist: 'Other',
                    albumArtistIds: ['other-id'],
                }),
            ])
            expect(res).toEqual({
                artist: 'Lead',
                albumArtist: 'Lead',
                artistIds: ['lead-id'],
                isCompilation: false,
            })
        })

        it('detects compilation heuristically when >=3 primary artists and none reaches 50%', () => {
            const res = resolveAlbumArtistSummary([
                makeTrack({ id: '1', artist: 'A', artists: ['A'], artistIds: ['a'] }),
                makeTrack({ id: '2', artist: 'B', artists: ['B'], artistIds: ['b'] }),
                makeTrack({ id: '3', artist: 'C', artists: ['C'], artistIds: ['c'] }),
            ])
            expect(res).toEqual({
                artist: COMPILATION_DISPLAY_NAME,
                albumArtist: COMPILATION_DISPLAY_NAME,
                artistIds: [],
                isCompilation: true,
            })
        })

        it('keeps dominant artist when >=3 artists exist but one has >=50% of tracks', () => {
            const res = resolveAlbumArtistSummary([
                makeTrack({ id: '1', artist: 'Jay', artists: ['Jay'], artistIds: ['jay'] }),
                makeTrack({ id: '2', artist: 'Jay', artists: ['Jay'], artistIds: ['jay'] }),
                makeTrack({ id: '3', artist: 'Eason', artists: ['Eason'], artistIds: ['eason'] }),
                makeTrack({ id: '4', artist: 'JJ', artists: ['JJ'], artistIds: ['jj'] }),
            ])
            expect(res).toEqual({
                artist: 'Jay',
                artistIds: ['jay'],
                isCompilation: false,
            })
        })

        it('detects explicit Various Artists compilation on majority of tracks', () => {
            const res = resolveAlbumArtistSummary([
                makeTrack({ id: '1', artist: 'A', albumArtist: 'Various Artists' }),
                makeTrack({ id: '2', artist: 'B', albumArtist: '群星' }),
                makeTrack({ id: '3', artist: 'C', albumArtist: 'Solo' }),
            ])
            expect(res.isCompilation).toBe(true)
            expect(res.artist).toBe(COMPILATION_DISPLAY_NAME)
            expect(res.artistIds).toEqual([])
        })
    })
})
