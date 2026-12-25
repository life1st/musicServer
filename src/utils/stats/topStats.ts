import type { Music } from '../../types/Music'
import type {
    PlayEvent,
    StatsDimension,
    TopStatsAlbumItem,
    TopStatsArtistItem,
    TopStatsItem,
    TopStatsSongItem,
} from '../../types/analytics'

export function computeTopStats(
    events: PlayEvent[],
    musicMap: Map<string, Music>,
    dimension: StatsDimension,
    limit = 20
): TopStatsItem[] {
    const safeLimit = Math.max(1, Math.min(100, limit))

    if (dimension === 'songs') {
        const map = new Map<
            string,
            { playCount: number; playedMs: number; completionSum: number; completionCount: number }
        >()
        for (const ev of events) {
            const cur = map.get(ev.musicId) ?? {
                playCount: 0,
                playedMs: 0,
                completionSum: 0,
                completionCount: 0,
            }
            if (ev.isEffectivePlay) cur.playCount += 1
            cur.playedMs += ev.playedMs
            if (typeof ev.completionRate === 'number' && Number.isFinite(ev.completionRate)) {
                cur.completionSum += ev.completionRate
                cur.completionCount += 1
            }
            map.set(ev.musicId, cur)
        }
        const items: TopStatsSongItem[] = Array.from(map.entries())
            .filter(([, v]) => v.playCount > 0 || v.playedMs > 0)
            .sort((a, b) => b[1].playCount - a[1].playCount || b[1].playedMs - a[1].playedMs)
            .slice(0, safeLimit)
            .map(([musicId, v]) => ({
                kind: 'songs',
                musicId,
                music: musicMap.get(musicId) ?? null,
                playCount: v.playCount,
                playedMs: v.playedMs,
                avgCompletionRate:
                    v.completionCount > 0 ? Number((v.completionSum / v.completionCount).toFixed(4)) : 0,
            }))
        return items
    }

    if (dimension === 'artists') {
        const map = new Map<
            string,
            { playCount: number; playedMs: number; songs: Set<string>; coverAlbumId?: string }
        >()
        for (const ev of events) {
            const music = musicMap.get(ev.musicId)
            const splitNames = Array.isArray(music?.artists) && music.artists.length > 0
                ? music.artists
                : [music?.artist?.trim() || '未知歌手']
            for (const artist of splitNames) {
                const cur = map.get(artist) ?? {
                    playCount: 0,
                    playedMs: 0,
                    songs: new Set<string>(),
                    coverAlbumId: music?.albumId || ev.albumId,
                }
                if (ev.isEffectivePlay) cur.playCount += 1
                cur.playedMs += ev.playedMs
                cur.songs.add(ev.musicId)
                if (!cur.coverAlbumId && (music?.albumId || ev.albumId)) {
                    cur.coverAlbumId = music?.albumId || ev.albumId
                }
                map.set(artist, cur)
            }
        }
        const items: TopStatsArtistItem[] = Array.from(map.entries())
            .sort((a, b) => b[1].playedMs - a[1].playedMs || b[1].playCount - a[1].playCount)
            .slice(0, safeLimit)
            .map(([artist, v]) => ({
                kind: 'artists',
                artist,
                playCount: v.playCount,
                playedMs: v.playedMs,
                uniqueSongs: v.songs.size,
                coverAlbumId: v.coverAlbumId,
            }))
        return items
    }

    // albums
    const map = new Map<
        string,
        { albumId: string; album: string; artist: string; playCount: number; playedMs: number; songs: Set<string> }
    >()
    for (const ev of events) {
        const music = musicMap.get(ev.musicId)
        const albumId = ev.albumId || music?.albumId || ''
        const album = music?.album?.trim() || '未知专辑'
        const key = albumId || album
        const cur = map.get(key) ?? {
            albumId,
            album,
            artist: music?.artist?.trim() || '未知歌手',
            playCount: 0,
            playedMs: 0,
            songs: new Set<string>(),
        }
        if (ev.isEffectivePlay) cur.playCount += 1
        cur.playedMs += ev.playedMs
        cur.songs.add(ev.musicId)
        map.set(key, cur)
    }
    const items: TopStatsAlbumItem[] = Array.from(map.values())
        .sort((a, b) => b.playedMs - a.playedMs || b.playCount - a.playCount)
        .slice(0, safeLimit)
        .map((v) => ({
            kind: 'albums',
            albumId: v.albumId,
            album: v.album,
            artist: v.artist,
            playCount: v.playCount,
            playedMs: v.playedMs,
            uniqueSongs: v.songs.size,
        }))
    return items
}
