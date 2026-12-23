export {
    LyricCacheOptions,
    resolveLyricCachePath,
    readCachedLyric,
    writeCachedLyric,
    deleteCachedLyric,
} from './cache'

export {
    decodeLyricBuffer,
    readSidecarLyric,
    extractEmbeddedLyric,
} from './localSource'

export {
    LyricQuery,
    LyricProvider,
    normalizeTrackQuery,
    lrclibProvider,
    neteaseProvider,
    searchOnlineLyrics,
    fetchOnlineLyric,
    fetchNeteaseLyricById,
} from './providers'
