import { Music } from './Music'
export interface Album {
    albumId: string;
    name: string;
    artist: string;
    albumArtist?: string;
    artistIds?: string[];
    isCompilation?: boolean;
    year?: string;
    musicIds: string[];
    coverId?: string;
    coverUrl?: string;
    songs?: Music[];
}