import { Music } from './Music'

export type AlbumSort = 'default' | 'latest' | 'pinyin' | 'artist' | 'year'
export type AlbumCoverSource = 'embedded' | 'local' | 'online' | 'manual'

export interface Album {
    albumId: string;
    name: string;
    artist: string;
    albumArtist?: string;
    artistIds?: string[];
    isCompilation?: boolean;
    year?: string;
    addedAt?: number;
    namePinyin?: string;
    artistPinyin?: string;
    musicIds: string[];
    coverId?: string;
    coverUrl?: string;
    coverSource?: AlbumCoverSource;
    coverFetchedAt?: number;
    coverMissAt?: number;
    songs?: Music[];
}
