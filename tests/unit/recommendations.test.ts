import { describe, it, expect } from 'vitest'
import type { Music } from '../../src/types/Music'
import { diversifyCandidates, getTimeSlotMeta } from '../../src/utils/recommendations'

function makeTrack(id: string, artist: string, albumId: string, genre = 'Pop', year = '2020'): Music {
    return {
        id,
        path: `/music/${id}.mp3`,
        title: `Title ${id}`,
        artist,
        album: `Album ${albumId}`,
        albumId,
        genre,
        year,
        size: 1000,
        extraInfo: {},
    }
}

describe('recommendations pure utils', () => {
    it('maps hours to the expected time slots', () => {
        expect(getTimeSlotMeta(8).slot).toBe('morning')
        expect(getTimeSlotMeta(14).slot).toBe('afternoon')
        expect(getTimeSlotMeta(20).slot).toBe('evening')
        expect(getTimeSlotMeta(23).slot).toBe('late_night')
        expect(getTimeSlotMeta(2).slot).toBe('late_night')
    })

    it('diversifies candidates respecting artist and album caps', () => {
        const tracks: Music[] = [
            makeTrack('t1', 'Jay', 'a1', 'Pop', '2004'),
            makeTrack('t2', 'Jay', 'a1', 'Pop', '2004'),
            makeTrack('t3', 'Jay', 'a1', 'Pop', '2004'),
            makeTrack('t4', 'Jay', 'a2', 'Pop', '2005'),
            makeTrack('t5', 'Eason', 'a3', 'Pop', '2006'),
            makeTrack('t6', 'Eason', 'a4', 'Rock', '2007'),
            makeTrack('t7', 'JJ', 'a5', 'Pop', '2008'),
            makeTrack('t8', 'GEM', 'a6', 'Pop', '2015'),
        ]
        const diversified = diversifyCandidates(
            tracks.map((m, idx) => ({ music: m, score: 100 - idx, reason: 'test' })),
            6,
            3,
            2,
        )
        expect(diversified).toHaveLength(6)
        const jayCount = diversified.filter((c) => c.music.artist === 'Jay').length
        const a1Count = diversified.filter((c) => c.music.albumId === 'a1').length
        expect(jayCount).toBeLessThanOrEqual(3)
        expect(a1Count).toBeLessThanOrEqual(2)
    })
})
