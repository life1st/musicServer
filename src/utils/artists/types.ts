import type { Music } from '../../types/Music'
import type { Album } from '../../types/Album'

export type ArtistCoverSource = 'manual' | 'local' | 'online' | 'album_fallback' | 'none'

export interface Artist {
    artistId: string;
    name: string;
    normalizedName?: string;
    pinyin: string;
    cover?: string;
    coverSource?: ArtistCoverSource;
    fallbackAlbumId?: string;
    songCount?: number;
    albumCount?: number;
    isAlbumArtist?: boolean;
    isCompilation?: boolean;
    aliases?: string[];
    coverFetchedAt?: number;
    coverMissAt?: number;
}

export interface ArtistOverride {
    artistId: string;
    name: string;
    cover?: string;
    coverSource?: 'manual' | 'local' | 'online';
    aliases?: string[];
    coverFetchedAt?: number;
    coverMissAt?: number;
}

export interface ArtistsUtilOptions {
    artistsDir?: string;
    uploadTmpDir?: string;
    coverDir?: string;
}

export interface GetArtistsOptions {
    includeCompilation?: boolean;
    albumArtistsOnly?: boolean;
    sortBy?: 'pinyin' | 'songCount' | 'albumCount';
    q?: string;
}

export interface RebuildArtistsProgress {
    phase: 'loading' | 'aggregating' | 'building' | 'saving';
    done: number;
    total: number;
}

export interface RebuildArtistsOptions {
    dirArtistCovers?: Map<string, string>;
    pruneOrphans?: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: RebuildArtistsProgress) => void;
    onLog?: (level: 'info' | 'warn' | 'error', message: string, filePath?: string) => void;
}

export interface ArtistDetail {
    artist: Artist;
    albums: Album[];
    songs: Music[];
    appearedSongs: Music[];
}

export interface AggArtist {
    artistId: string;
    name: string;
    songIds: Set<string>;
    primaryAlbumIds: Set<string>;
    allAlbumIds: Set<string>;
    albumTrackCounts: Map<string, number>;
    parentDirs: Map<string, number>;
}

export interface MergeArtistsWritebackStats {
    total: number;
    updated: number;
    skipped: number;
    failed: number;
}

export interface MergeArtistsResult {
    status: boolean;
    target?: Artist;
    writeback?: MergeArtistsWritebackStats;
    error?: string;
}
