import {
    PRIMARY_GENRES,
    SEMANTIC_ERAS,
    SEMANTIC_LANGUAGES,
    SEMANTIC_MOODS,
    SEMANTIC_SCENES,
    SEMANTIC_SCHEMA_VERSION,
    SUB_GENRES,
    VOCAL_TYPES,
    type SemanticExportBatch,
    type SemanticExportTrackInput,
} from '../../types/semantics'

export function buildAlbumGroupedBatches(
    tracks: SemanticExportTrackInput[],
    batchSize = 25
): SemanticExportBatch[] {
    const safeBatchSize = Math.max(1, Math.min(100, Math.floor(batchSize)))
    const albumGroups = new Map<string, SemanticExportTrackInput[]>()

    for (const track of tracks) {
        const key = (track.album || '').trim().toLowerCase() || '__single__'
        const list = albumGroups.get(key)
        if (list) list.push(track)
        else albumGroups.set(key, [track])
    }

    // Sort groups deterministically: larger albums first, then alphabetical
    const sortedGroups = Array.from(albumGroups.entries()).sort((a, b) => {
        if (a[0] === '__single__') return 1
        if (b[0] === '__single__') return -1
        return a[0].localeCompare(b[0])
    })

    const batches: SemanticExportBatch[] = []
    let pending: SemanticExportTrackInput[] = []
    let pendingAlbums = new Set<string>()
    let batchCounter = 0

    const flushPending = () => {
        if (pending.length === 0) return
        batchCounter += 1
        const albumLabel =
            pendingAlbums.size === 1
                ? Array.from(pendingAlbums)[0]
                : `Mixed (${pendingAlbums.size} albums)`
        batches.push({
            batchId: `batch_${String(batchCounter).padStart(4, '0')}`,
            album: albumLabel,
            year: pending.find((t) => t.year)?.year,
            tracks: pending,
        })
        pending = []
        pendingAlbums = new Set<string>()
    }

    for (const [, groupTracks] of sortedGroups) {
        // If a single album exceeds safeBatchSize, flush pending and chunk the album cleanly
        if (groupTracks.length >= safeBatchSize) {
            flushPending()
            for (let i = 0; i < groupTracks.length; i += safeBatchSize) {
                const slice = groupTracks.slice(i, i + safeBatchSize)
                batchCounter += 1
                batches.push({
                    batchId: `batch_${String(batchCounter).padStart(4, '0')}`,
                    album: slice[0]?.album || 'Unknown Album',
                    albumArtist: slice[0]?.artist,
                    year: slice.find((t) => t.year)?.year,
                    tracks: slice,
                })
            }
            continue
        }

        // Pack smaller albums together without splitting an album across batches when possible
        if (pending.length + groupTracks.length > safeBatchSize) {
            flushPending()
        }
        for (const t of groupTracks) {
            pending.push(t)
            pendingAlbums.add(t.album || 'Single')
        }
    }

    flushPending()
    return batches
}

export function buildTaggingSystemPrompt(): string {
    return [
        'You are a musicologist and per-track music metadata tagging engine for a personal music library.',
        'Given a JSON batch of tracks (grouped by album for context), output ONLY valid JSON matching the exact schema below.',
        'You MUST strictly choose enum values from the allowed vocabularies. Never invent new enum values.',
        '',
        'Per-track quality rules (CRITICAL):',
        '- Tag EACH track individually by its actual musical arrangement, tempo, and mood. NEVER copy one generic artist/album template across contrasting songs (e.g. separate upbeat dance/rock anthems from slow ballads).',
        '- Place the 2 most defining moods and 2 most defining scenes first (at most 2 each).',
        '- Live versions (excluding unplugged/acoustic/piano): bump energy by +1 (max 5).',
        '- Remix / Club / Dub versions: energy >= 4, tempo >= 4, include "party" in scenes.',
        '- Instrumental / Karaoke / Backing tracks: set language="instrumental" and vocalType="none".',
        '- Formal instrumental album tracks (e.g. OST scores, artistic ambient/electronic tracks) deserve normal high confidence (0.85-0.95).',
        '- Non-song audio ONLY (Intro, Outro, Interlude, Skit, Voice Memo, radio jingles, alarms, spoken talk) or severely corrupted/unidentifiable metadata: set confidence <= 0.45.',
        '',
        'Allowed vocabularies:',
        `- primaryGenre (1 value, required): ${PRIMARY_GENRES.join(', ')}`,
        `- subGenres (1 to 3 values): ${SUB_GENRES.join(', ')}`,
        `- moods (1 to 2 values): ${SEMANTIC_MOODS.join(', ')}`,
        `- scenes (1 to 2 values): ${SEMANTIC_SCENES.join(', ')}`,
        `- language (1 value): ${SEMANTIC_LANGUAGES.join(', ')}`,
        `- vocalType (1 value): ${VOCAL_TYPES.join(', ')}`,
        `- era (1 value): ${SEMANTIC_ERAS.join(', ')}`,
        '',
        'Numeric scales (integers 1 to 5):',
        '- energy: 1=very calm/ambient, 3=moderate pop/rock, 5=explosive/heavy',
        '- valence: 1=sad/dark/melancholic, 3=neutral/bittersweet, 5=joyful/bright',
        '- tempo: 1=very slow ballad, 3=mid-tempo, 5=fast/driving',
        '- confidence: float 0.0 to 1.0 (use <= 0.45 for non-song tracks or unidentifiable/corrupted metadata)',
        '',
        'Output format (strict JSON object, no markdown fences):',
        '{"items":[{"musicId":"...","primaryGenre":"...","subGenres":["..."],"moods":["..."],"scenes":["..."],"energy":3,"valence":3,"tempo":3,"language":"zh","vocalType":"male","era":"2000s","confidence":0.9}]}',
    ].join('\n')
}

export function buildTaggingUserPrompt(batch: SemanticExportBatch): string {
    const compactTracks = batch.tracks.map((t) => ({
        musicId: t.musicId,
        title: t.title,
        artist: t.artist,
        album: t.album,
        ...(t.year ? { year: t.year } : {}),
        ...(t.rawGenre ? { rawGenre: t.rawGenre } : {}),
        ...(t.lyricSnippet ? { lyricSnippet: t.lyricSnippet } : {}),
    }))
    return JSON.stringify({
        schemaVersion: SEMANTIC_SCHEMA_VERSION,
        batchId: batch.batchId,
        albumContext: batch.album,
        tracks: compactTracks,
    })
}
