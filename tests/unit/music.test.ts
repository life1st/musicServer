import { describe, it, expect } from 'vitest'
import type { Music } from '../../src/types/Music'
import { genMusicKeyword } from '../../src/utils/music'

function makeMusic(overrides: Partial<Music>): Music {
    return {
        id: 'm1',
        path: '/music/Artist/Album/Song.mp3',
        title: '',
        artist: '',
        album: '',
        genre: '',
        size: 1000,
        extraInfo: {},
        ...overrides,
    }
}

describe('genMusicKeyword', () => {
    it('includes both lowercase and original casing for mixed-case English strings', () => {
        const kw = genMusicKeyword(makeMusic({
            title: 'Midnight Rain',
            artist: 'Taylor Swift',
            album: 'Midnights',
            genre: 'Pop',
            path: '/music/Taylor/Midnights/track01.mp3',
        }))
        expect(kw).toContain('midnight rain Midnight Rain')
        expect(kw).toContain('taylor swift Taylor Swift')
        expect(kw).toContain('midnights Midnights')
        expect(kw).toContain('pop Pop')
        expect(kw).toContain('track01')
    })

    it('does not duplicate already-lowercase or Chinese-only segments', () => {
        const kw = genMusicKeyword(makeMusic({
            title: '晴天',
            artist: '周杰伦',
            album: '叶惠美',
            genre: '华语流行',
            path: '/music/周杰伦/叶惠美/晴天.flac',
        }))
        const tokens = kw.split(' ')
        expect(tokens.filter(t => t === '晴天')).toHaveLength(1)
        expect(tokens.filter(t => t === '华语流行')).toHaveLength(1)
    })

    it('extracts up to two trailing parent directory names for dirKeywords', () => {
        const kwDeep = genMusicKeyword(makeMusic({
            title: 'song',
            path: '/data/music/rock/classic/track.mp3',
        }))
        expect(kwDeep).toContain('classic')
        expect(kwDeep).toContain('rock')
        expect(kwDeep).not.toContain('data')
        expect(kwDeep).not.toContain('music')

        const kwShallow = genMusicKeyword(makeMusic({
            title: 'song',
            path: '/solo/track.mp3',
        }))
        expect(kwShallow).toContain('solo')
    })

    it('omits basename when title already includes it and includes basename otherwise', () => {
        const included = genMusicKeyword(makeMusic({
            title: '01 - Hello World (Remix)',
            path: '/music/a/b/Hello World.mp3',
        }))
        expect(included.split('Hello World').length - 1).toBe(1) // original casing inside title only
        expect(included.split('hello world').length - 1).toBe(1) // lowercased copy inside title only

        const different = genMusicKeyword(makeMusic({
            title: 'My Track',
            path: '/music/a/b/file-basename.mp3',
        }))
        expect(different).toContain('file-basename')
    })

    it('includes artists array and albumArtist when present', () => {
        const kw = genMusicKeyword(makeMusic({
            title: 'collab',
            artist: 'Alice & Bob',
            artists: ['Alice', 'Bob'],
            albumArtist: 'Various Artists',
            path: '/music/VA/comp/collab.mp3',
        }))
        expect(kw).toContain('alice bob Alice Bob')
        expect(kw).toContain('various artists Various Artists')
    })
})
