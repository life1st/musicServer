import { libraryModel } from '../model/libraryModel'
import { parseLrc } from '../shareCommon/lrcParser'
import { LyricResponse, LyricSearchResult, LyricSearchWithMetaResponse, LyricSource } from '../types/Lyric'
import {
    deleteCachedLyric,
    extractEmbeddedLyric,
    fetchNeteaseLyricDetailed,
    fetchOnlineLyric,
    readCachedLyric,
    readSidecarLyric,
    searchOnlineLyrics,
    searchOnlineLyricsWithMeta,
    writeCachedLyric,
} from '../utils/lyrics'

const MISS_CACHE_TTL_MS = 5 * 60 * 1000
const MAX_MISS_CACHE_ENTRIES = 1000

class Lyrics {
    private inFlight = new Map<string, Promise<LyricResponse | null>>()
    private missCache = new Map<string, number>()

    private buildResponse(musicId: string, raw: string, source: LyricSource): LyricResponse {
        const parsed = parseLrc(raw)
        const hasLyrics = parsed.synced
            ? parsed.lines.length > 0
            : parsed.plainLines.length > 0

        const response: LyricResponse = {
            musicId,
            hasLyrics,
            synced: parsed.synced,
            raw,
            lines: parsed.lines,
            plainLines: parsed.plainLines,
            source,
        }
        if (Object.keys(parsed.meta).length > 0) {
            response.meta = parsed.meta
        }
        return response
    }

    private buildEmptyResponse(musicId: string): LyricResponse {
        return {
            musicId,
            hasLyrics: false,
            synced: false,
            raw: '',
            lines: [],
            plainLines: [],
            source: 'none',
        }
    }

    private isMissCached(musicId: string): boolean {
        const missedAt = this.missCache.get(musicId)
        if (!missedAt) return false
        if (Date.now() - missedAt > MISS_CACHE_TTL_MS) {
            this.missCache.delete(musicId)
            return false
        }
        this.missCache.delete(musicId)
        this.missCache.set(musicId, missedAt)
        return true
    }

    private setMissCache(musicId: string): void {
        if (this.missCache.has(musicId)) {
            this.missCache.delete(musicId)
        }
        this.missCache.set(musicId, Date.now())
        while (this.missCache.size > MAX_MISS_CACHE_ENTRIES) {
            const oldestKey = this.missCache.keys().next().value
            if (oldestKey === undefined) break
            this.missCache.delete(oldestKey)
        }
    }

    private async tryWriteCache(musicPath: string, content: string): Promise<void> {
        try {
            await writeCachedLyric(musicPath, content)
        } catch (err) {
            console.warn('[lyrics] failed to write cache:', musicPath, err)
        }
    }

    private async resolveLyric(
        musicId: string,
        options?: { refresh?: boolean; allowOnline?: boolean },
    ): Promise<LyricResponse | null> {
        const { refresh = false, allowOnline = true } = options || {}
        const music = await libraryModel.getMusic(musicId)
        if (!music) {
            return null
        }

        if (!refresh) {
            const cached = await readCachedLyric(music.path)
            if (cached) {
                return this.buildResponse(musicId, cached, 'cache')
            }

            const sidecar = await readSidecarLyric(music.path)
            if (sidecar) {
                await this.tryWriteCache(music.path, sidecar)
                this.missCache.delete(musicId)
                return this.buildResponse(musicId, sidecar, 'sidecar')
            }

            const embedded = await extractEmbeddedLyric(music)
            if (embedded) {
                await this.tryWriteCache(music.path, embedded)
                this.missCache.delete(musicId)
                return this.buildResponse(musicId, embedded, 'embedded')
            }

            if (allowOnline && !this.isMissCached(musicId)) {
                const online = await fetchOnlineLyric({
                    title: music.title,
                    artist: music.artist,
                    album: music.album,
                })
                if (online) {
                    await this.tryWriteCache(music.path, online)
                    this.missCache.delete(musicId)
                    return this.buildResponse(musicId, online, 'online')
                }
            }
        } else {
            this.missCache.delete(musicId)

            if (allowOnline) {
                const online = await fetchOnlineLyric({
                    title: music.title,
                    artist: music.artist,
                    album: music.album,
                })
                if (online) {
                    await this.tryWriteCache(music.path, online)
                    return this.buildResponse(musicId, online, 'online')
                }
            }

            const sidecar = await readSidecarLyric(music.path)
            if (sidecar) {
                await this.tryWriteCache(music.path, sidecar)
                return this.buildResponse(musicId, sidecar, 'sidecar')
            }

            const embedded = await extractEmbeddedLyric(music)
            if (embedded) {
                await this.tryWriteCache(music.path, embedded)
                return this.buildResponse(musicId, embedded, 'embedded')
            }
        }

        if (allowOnline) {
            this.setMissCache(musicId)
        }
        return this.buildEmptyResponse(musicId)
    }

    async getLyricByMusicId(
        musicId: string,
        options?: { refresh?: boolean; allowOnline?: boolean },
    ): Promise<LyricResponse | null> {
        const refresh = Boolean(options?.refresh)
        const allowOnline = options?.allowOnline !== false
        const key = `${musicId}:${refresh ? '1' : '0'}:${allowOnline ? '1' : '0'}`
        const existing = this.inFlight.get(key)
        if (existing) {
            return existing
        }

        const promise = this.resolveLyric(musicId, options).finally(() => {
            this.inFlight.delete(key)
        })
        this.inFlight.set(key, promise)
        return promise
    }

    async searchLyrics(params: {
        name: string;
        artist?: string;
        album?: string;
    }): Promise<LyricSearchResult[]> {
        return searchOnlineLyrics({
            title: params.name,
            artist: params.artist,
            album: params.album,
        })
    }

    async searchLyricsWithMeta(params: {
        name: string;
        artist?: string;
        album?: string;
    }): Promise<LyricSearchWithMetaResponse> {
        return searchOnlineLyricsWithMeta({
            title: params.name,
            artist: params.artist,
            album: params.album,
        })
    }

    async saveLyric(musicId: string, text: string): Promise<LyricResponse | null> {
        const music = await libraryModel.getMusic(musicId)
        if (!music) {
            return null
        }

        await writeCachedLyric(music.path, text)
        this.missCache.delete(musicId)
        return this.buildResponse(musicId, text, 'manual')
    }

    async saveLyricFromProvider(
        musicId: string,
        provider: 'netease',
        providerId: string | number,
    ): Promise<
        | { status: 'ok'; lyric: LyricResponse }
        | { status: 'music_not_found' }
        | { status: 'lyric_not_found'; detail?: string; providerCode?: number; httpStatus?: number }
    > {
        const music = await libraryModel.getMusic(musicId)
        if (!music) {
            return { status: 'music_not_found' }
        }

        const fetched = provider === 'netease'
            ? await fetchNeteaseLyricDetailed(providerId)
            : { lyric: null, detail: `unsupported provider: ${String(provider)}`, durationMs: 0 }
        const text = fetched.lyric
        if (!text || !text.trim()) {
            return {
                status: 'lyric_not_found',
                detail: fetched.detail,
                providerCode: fetched.providerCode,
                httpStatus: fetched.httpStatus,
            }
        }

        await writeCachedLyric(music.path, text)
        this.missCache.delete(musicId)
        return {
            status: 'ok',
            lyric: this.buildResponse(musicId, text, 'manual'),
        }
    }

    async deleteLyric(musicId: string): Promise<{ deleted: boolean } | null> {
        const music = await libraryModel.getMusic(musicId)
        if (!music) {
            return null
        }

        const deleted = await deleteCachedLyric(music.path)
        this.missCache.delete(musicId)
        return { deleted }
    }
}

const lyrics = new Lyrics()
export default lyrics
export { Lyrics }
