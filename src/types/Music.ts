export type LibrarySort = 'default' | 'latest' | 'pinyin' | 'artist' | 'year'

export interface Music {
    id: string;
    path: string;
    title: string;
    artist: string;
    rawArtist?: string;
    artists?: string[];
    artistIds?: string[];
    albumArtist?: string;
    albumArtistIds?: string[];
    album: string;
    genre: string;
    year?: string;
    size: string | number;
    mtimeMs?: number;
    addedAt?: number;
    titlePinyin?: string;
    artistPinyin?: string;
    albumId?: string;
    coverId?: string;
    coverUrl?: string;
    keyword?: string;
    trackNumber?: string;
    metaIssues?: string[];
    extraInfo: {};
}
