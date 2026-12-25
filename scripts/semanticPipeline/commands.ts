import fs from 'fs'
import path from 'path'
import axios from 'axios'
import { libraryModel } from '../../src/model/libraryModel'
import { trackSemanticsModel } from '../../src/model/trackSemanticsModel'
import { readCachedLyric, readSidecarLyric } from '../../src/utils/lyrics'
import {
    SEMANTIC_SCHEMA_VERSION,
    type SemanticExportPayload,
    type SemanticExportTrackInput,
    type TrackSemanticsRecord,
} from '../../src/types/semantics'
import {
    buildAlbumGroupedBatches,
    computeTrackMetaHash,
    extractLyricSnippet,
    validateAndNormalizeSemantics,
} from '../../src/utils/semantics'
import { callLlmForBatch } from '../../src/controller/semanticsTagger'
import { getSemanticsWorkDir } from './cli'
import {
    appendJsonlLines,
    ensureParentDir,
    readDoneIdsFromJsonl,
    readExportPayload,
    readTaggedItemsFile,
    writeExportPayload,
} from './io'

type Flags = Record<string, string | boolean>

function resolveRemoteConfig(flags: Flags): { baseUrl: string; cookie: string } {
    const baseUrl =
        (typeof flags.url === 'string' && flags.url.trim()) ||
        process.env.MUSIC_SERVER_URL ||
        'http://localhost:3000'
    const cookie =
        (typeof flags.cookie === 'string' && flags.cookie.trim()) ||
        process.env.MUSIC_SERVER_COOKIE ||
        ''
    return { baseUrl: baseUrl.replace(/\/+$/, ''), cookie }
}

function toExportTrackInput(
    music: {
        id: string
        title?: string
        artist?: string
        artists?: string[]
        album?: string
        year?: string
        genre?: string
    },
    metaHash: string,
    lyricSnippet?: string
): SemanticExportTrackInput {
    return {
        musicId: music.id,
        title: music.title || '',
        artist: music.artist || '',
        ...(Array.isArray(music.artists) && music.artists.length > 1 ? { artists: music.artists } : {}),
        album: music.album || '',
        ...(music.year ? { year: music.year } : {}),
        ...(music.genre ? { rawGenre: music.genre } : {}),
        ...(lyricSnippet ? { lyricSnippet } : {}),
        metaHash,
    }
}

export async function runExport(flags: Flags): Promise<void> {
    const batchSize = Math.max(1, Number(flags['batch-size'] || 25))
    const limit = flags.limit ? Math.max(1, Number(flags.limit)) : 0
    const force = Boolean(flags.force)
    const withLyrics = Boolean(flags['with-lyrics'])
    const includeManual = Boolean(flags['include-manual'])
    const outPath =
        typeof flags.out === 'string'
            ? path.resolve(flags.out)
            : path.join(getSemanticsWorkDir(), 'export-batches.json')

    const [allMusics, existingMap] = await Promise.all([
        libraryModel.getMusicList(0, 100_000),
        trackSemanticsModel.getAllMap(),
    ])

    const pendingTracks: SemanticExportTrackInput[] = []
    let skippedUpToDate = 0
    let skippedManual = 0

    for (const music of allMusics) {
        const metaHash = computeTrackMetaHash(music)
        const existing = existingMap.get(music.id)
        if (!includeManual && existing && existing.source === 'manual') {
            skippedManual += 1
            continue
        }
        if (!force && existing && existing.metaHash === metaHash) {
            skippedUpToDate += 1
            continue
        }

        let lyricSnippet = ''
        if (withLyrics && music.path) {
            const rawLrc = (await readCachedLyric(music.path)) || (await readSidecarLyric(music.path)) || ''
            if (rawLrc) {
                lyricSnippet = extractLyricSnippet(rawLrc, 4, 160)
            }
        }

        pendingTracks.push(toExportTrackInput(music, metaHash, lyricSnippet))
        if (limit > 0 && pendingTracks.length >= limit) break
    }

    const batches = buildAlbumGroupedBatches(pendingTracks, batchSize)
    const payload: SemanticExportPayload = {
        schemaVersion: SEMANTIC_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        totalTracks: pendingTracks.length,
        totalBatches: batches.length,
        batches,
    }
    writeExportPayload(outPath, payload)

    console.log(
        `[semantics:export] Exported ${pendingTracks.length} tracks (${batches.length} batches, skipped ${skippedUpToDate} up-to-date, ${skippedManual} manual) -> ${outPath}`
    )
}

export async function runTag(flags: Flags): Promise<void> {
    const apiUrl =
        (typeof flags['api-url'] === 'string' && flags['api-url']) ||
        process.env.LLM_API_URL ||
        'https://api.openai.com/v1'
    const apiKey =
        (typeof flags['api-key'] === 'string' && flags['api-key']) || process.env.LLM_API_KEY || ''
    const model =
        (typeof flags.model === 'string' && flags.model) || process.env.LLM_MODEL || 'gpt-4o-mini'
    const concurrency = Math.max(1, Math.min(10, Number(flags.concurrency || 2)))
    const autoImport = Boolean(flags.import)

    if (!apiKey) {
        console.error('[semantics:tag] Missing API key. Set LLM_API_KEY env var or pass --api-key=<key>.')
        process.exitCode = 1
        return
    }

    const inPath =
        typeof flags.in === 'string'
            ? path.resolve(flags.in)
            : path.join(getSemanticsWorkDir(), 'export-batches.json')
    const outPath =
        typeof flags.out === 'string'
            ? path.resolve(flags.out)
            : path.join(getSemanticsWorkDir(), 'tagged-results.jsonl')

    if (!fs.existsSync(inPath)) {
        console.error(`[semantics:tag] Input file not found: ${inPath}. Run semantics:export first.`)
        process.exitCode = 1
        return
    }

    const exportPayload = readExportPayload(inPath)
    const trackInputMap = new Map<string, SemanticExportTrackInput>()
    for (const batch of exportPayload.batches) {
        for (const t of batch.tracks) trackInputMap.set(t.musicId, t)
    }

    const doneIds = readDoneIdsFromJsonl(outPath)
    const pendingBatches = exportPayload.batches
        .map((b) => ({ ...b, tracks: b.tracks.filter((t) => !doneIds.has(t.musicId)) }))
        .filter((b) => b.tracks.length > 0)

    console.log(
        `[semantics:tag] Model=${model}, batches=${pendingBatches.length} (resumed ${doneIds.size} tracks), concurrency=${concurrency}`
    )

    ensureParentDir(outPath)
    let cursor = 0
    let okCount = 0
    let invalidCount = 0
    const recordsToImport: TrackSemanticsRecord[] = []

    const worker = async () => {
        while (cursor < pendingBatches.length) {
            const idx = cursor++
            const batch = pendingBatches[idx]
            try {
                const rawItems = await callLlmForBatch({ apiUrl, apiKey, model, batch })
                const now = Date.now()
                const lines: string[] = []
                for (const raw of rawItems) {
                    const musicId = typeof raw.musicId === 'string' ? raw.musicId : ''
                    const input = trackInputMap.get(musicId)
                    if (!musicId || !input) {
                        invalidCount += 1
                        continue
                    }
                    const validated = validateAndNormalizeSemantics(raw, input.year)
                    if (!validated.ok || !validated.value) {
                        invalidCount += 1
                        console.warn(`[semantics:tag] Invalid record for ${musicId}: ${validated.errors.join('; ')}`)
                        continue
                    }
                    const record: TrackSemanticsRecord = {
                        ...validated.value,
                        musicId,
                        metaHash: input.metaHash,
                        schemaVersion: SEMANTIC_SCHEMA_VERSION,
                        model,
                        source: 'llm',
                        taggedAt: now,
                        updatedAt: now,
                    }
                    lines.push(JSON.stringify(record))
                    recordsToImport.push(record)
                    okCount += 1
                }
                appendJsonlLines(outPath, lines)
                console.log(
                    `[semantics:tag] Completed ${batch.batchId} (${idx + 1}/${pendingBatches.length}): +${lines.length} tracks`
                )
            } catch (err) {
                console.error(
                    `[semantics:tag] Batch ${batch.batchId} permanently failed:`,
                    err instanceof Error ? err.message : String(err)
                )
            }
        }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()))
    console.log(`[semantics:tag] Done. Valid=${okCount}, Invalid/Skipped=${invalidCount}, Output=${outPath}`)

    if (autoImport && recordsToImport.length > 0) {
        const res = await trackSemanticsModel.bulkUpsert(recordsToImport, {
            preserveManual: !flags['overwrite-manual'],
        })
        console.log(
            `[semantics:tag] Auto-imported ${res.upserted} records (skipped ${res.skippedManual} manual) into trackSemanticsModel.`
        )
    }
}

export async function runImport(flags: Flags): Promise<void> {
    const inPath =
        typeof flags.in === 'string'
            ? path.resolve(flags.in)
            : path.join(getSemanticsWorkDir(), 'tagged-results.jsonl')
    const model = typeof flags.model === 'string' ? flags.model : undefined

    if (!fs.existsSync(inPath)) {
        console.error(`[semantics:import] Input file not found: ${inPath}`)
        process.exitCode = 1
        return
    }

    const allMusics = await libraryModel.getMusicList(0, 100_000)
    const musicMap = new Map(allMusics.map((m) => [m.id, m]))
    const rawItems = readTaggedItemsFile(inPath)

    const now = Date.now()
    const validRecords: TrackSemanticsRecord[] = []
    let skippedMissing = 0
    let skippedInvalid = 0
    let warningCount = 0

    for (const raw of rawItems) {
        const musicId = typeof raw.musicId === 'string' ? raw.musicId.trim() : ''
        const music = musicMap.get(musicId)
        if (!music) {
            skippedMissing += 1
            continue
        }
        const validated = validateAndNormalizeSemantics(raw, music.year)
        warningCount += validated.warnings.length
        if (!validated.ok || !validated.value) {
            skippedInvalid += 1
            console.warn(`[semantics:import] Rejected ${musicId} (${music.title}): ${validated.errors.join('; ')}`)
            continue
        }

        const recordModel = model || (typeof raw.model === 'string' && raw.model) || 'external-llm'
        const recordSource = raw.source === 'manual' || raw.source === 'fallback' ? raw.source : 'llm'

        validRecords.push({
            ...validated.value,
            musicId,
            metaHash:
                typeof raw.metaHash === 'string' && raw.metaHash
                    ? raw.metaHash
                    : computeTrackMetaHash(music),
            schemaVersion: SEMANTIC_SCHEMA_VERSION,
            model: recordModel,
            source: recordSource,
            taggedAt: typeof raw.taggedAt === 'number' ? raw.taggedAt : now,
            updatedAt: now,
        })
    }

    const { upserted, skippedManual } = await trackSemanticsModel.bulkUpsert(validRecords, {
        preserveManual: !flags['overwrite-manual'],
    })
    console.log(
        `[semantics:import] Upserted=${upserted}, SkippedManual=${skippedManual}, Warnings=${warningCount}, MissingInLibrary=${skippedMissing}, Invalid=${skippedInvalid}`
    )
}

export async function runStats(): Promise<void> {
    const allMusics = await libraryModel.getMusicList(0, 100_000)
    const stats = await trackSemanticsModel.getCoverageStats(allMusics)
    const pct =
        stats.totalTracks > 0
            ? ((stats.upToDateTracks / stats.totalTracks) * 100).toFixed(1)
            : '0.0'

    console.log('=== mies/music Semantic Coverage ===')
    console.log(`Total library tracks : ${stats.totalTracks}`)
    console.log(`Tagged (up-to-date)  : ${stats.upToDateTracks} (${pct}%)`)
    console.log(`Tagged (stale hash)  : ${stats.staleTracks}`)
    console.log(`Untagged             : ${stats.untaggedTracks}`)
    console.log(`Avg confidence       : ${stats.avgConfidence}`)
    console.log(`Low confidence (<0.5): ${stats.lowConfidenceTracks}`)

    const genres = Object.entries(stats.primaryGenreCounts).sort((a, b) => b[1] - a[1])
    if (genres.length > 0) {
        console.log('Primary genre breakdown:')
        for (const [g, count] of genres) console.log(`  - ${g.padEnd(12)} ${count}`)
    }
}

export async function runPush(flags: Flags): Promise<void> {
    const { baseUrl, cookie } = resolveRemoteConfig(flags)
    const inPath =
        typeof flags.in === 'string'
            ? path.resolve(flags.in)
            : path.join(getSemanticsWorkDir(), 'tagged-results.jsonl')
    const chunkSize = Math.max(1, Math.min(500, Number(flags['chunk-size'] || 200)))
    const preserveManual = !flags['overwrite-manual']
    const model = typeof flags.model === 'string' ? flags.model : undefined

    if (!fs.existsSync(inPath)) {
        console.error(`[semantics:push] Input file not found: ${inPath}`)
        process.exitCode = 1
        return
    }

    const rawItems = readTaggedItemsFile(inPath)
    if (rawItems.length === 0) {
        console.log('[semantics:push] No items found in input file.')
        return
    }

    const endpoint = `${baseUrl}/api/semantics/bulk-import`
    let totalUpserted = 0
    let totalSkippedManual = 0
    let totalSkippedMissing = 0
    let totalSkippedInvalid = 0

    for (let i = 0; i < rawItems.length; i += chunkSize) {
        const chunk = rawItems.slice(i, i + chunkSize)
        const resp = await axios.post(
            endpoint,
            { items: chunk, preserveManual, ...(model ? { model } : {}) },
            {
                headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
                timeout: 60_000,
            }
        )
        const d = resp.data || {}
        totalUpserted += Number(d.upserted ?? 0)
        totalSkippedManual += Number(d.skippedManual ?? 0)
        totalSkippedMissing += Number(d.skippedMissing ?? 0)
        totalSkippedInvalid += Number(d.skippedInvalid ?? 0)
        console.log(
            `[semantics:push] Chunk ${Math.floor(i / chunkSize) + 1}/${Math.ceil(rawItems.length / chunkSize)}: upserted=${d.upserted ?? 0}, skippedManual=${d.skippedManual ?? 0}, missing=${d.skippedMissing ?? 0}, invalid=${d.skippedInvalid ?? 0}`
        )
    }

    console.log(
        `[semantics:push] Done -> total=${rawItems.length}, upserted=${totalUpserted}, skippedManual=${totalSkippedManual}, missing=${totalSkippedMissing}, invalid=${totalSkippedInvalid}`
    )
}

export async function runPull(flags: Flags): Promise<void> {
    const { baseUrl, cookie } = resolveRemoteConfig(flags)
    const status =
        typeof flags.status === 'string' && flags.status.trim()
            ? flags.status.trim()
            : 'untagged,stale'
    const batchSize = Math.max(1, Number(flags['batch-size'] || 25))
    const outPath =
        typeof flags.out === 'string'
            ? path.resolve(flags.out)
            : path.join(getSemanticsWorkDir(), 'remote-pending-batches.json')

    const statuses = status.split(',').map((s) => s.trim()).filter(Boolean)
    const seenIds = new Set<string>()
    const pendingTracks: SemanticExportTrackInput[] = []

    for (const st of statuses) {
        for (let page = 1; page <= 200; page += 1) {
            const endpoint = `${baseUrl}/api/semantics/tracks?status=${encodeURIComponent(st)}&page=${page}&limit=100`
            const resp = await axios.get(endpoint, {
                headers: { Accept: 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
                timeout: 30_000,
            })
            const data = resp.data || {}
            const items = Array.isArray(data.items) ? data.items : []
            if (items.length === 0) break

            for (const entry of items) {
                const music = entry?.music
                if (!music?.id || seenIds.has(music.id)) continue
                seenIds.add(music.id)
                pendingTracks.push(toExportTrackInput(music, computeTrackMetaHash(music)))
            }
            if (page * 100 >= Number(data.total ?? 0)) break
        }
    }

    const batches = buildAlbumGroupedBatches(pendingTracks, batchSize)
    writeExportPayload(outPath, {
        schemaVersion: SEMANTIC_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        totalTracks: pendingTracks.length,
        totalBatches: batches.length,
        batches,
    })
    console.log(
        `[semantics:pull] Pulled ${pendingTracks.length} tracks (status=${statuses.join(',')}, ${batches.length} batches) -> ${outPath}`
    )
}
