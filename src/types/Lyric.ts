export interface LyricLine {
    time: number;
    text: string;
    subLines?: string[];
}

export interface LyricMeta {
    ti?: string;
    ar?: string;
    al?: string;
    by?: string;
    offset?: number;
}

export interface ParsedLrc {
    synced: boolean;
    lines: LyricLine[];
    plainLines: string[];
    meta: LyricMeta;
}

export type LyricSource = 'cache' | 'sidecar' | 'embedded' | 'online' | 'manual' | 'none';

export interface LyricResponse {
    musicId: string;
    hasLyrics: boolean;
    synced: boolean;
    raw: string;
    lines: LyricLine[];
    plainLines: string[];
    source: LyricSource;
    meta?: LyricMeta;
}

export type LyricProviderName = 'lrclib' | 'netease';

export interface LyricSearchResult {
    id: string | number;
    trackName: string;
    artistName: string;
    albumName?: string;
    duration?: number;
    synced: boolean;
    syncedLyrics?: string;
    plainLyrics?: string;
    provider: LyricProviderName;
}

export interface LyricProviderDiagnostic {
    provider: LyricProviderName;
    ok: boolean;
    count: number;
    durationMs: number;
    error?: string;
    httpStatus?: number;
    providerCode?: number;
}

export interface LyricSearchWithMetaResponse {
    items: LyricSearchResult[];
    providers: Record<LyricProviderName, LyricProviderDiagnostic>;
}
