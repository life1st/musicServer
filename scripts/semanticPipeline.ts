import fs from 'fs'
import path from 'path'
import axios from 'axios'
import { libraryModel } from '../src/model/libraryModel'
import { trackSemanticsModel } from '../src/model/trackSemanticsModel'
import { CONFIG_DIR } from '../src/utils/path'
import { getDir } from '../src/utils/file'
import { readCachedLyric, readSidecarLyric } from '../src/utils/lyrics'
import {
    SEMANTIC_SCHEMA_VERSION,
    type SemanticExportPayload,
    type SemanticExportTrackInput,
    type TrackSemanticsRecord,
} from '../src/types/semantics'
import {
    buildAlbumGroupedBatches,
    computeTrackMetaHash,
    extractLyricSnippet,
    validateAndNormalizeSemantics,
} from '../src/utils/semantics'
import { callLlmForBatch, stripJsonFences } from '../src/controller/semanticsTagger'

interface CliArgs {
    command: string
    flags: Record<string, string | boolean>
}

function parseArgs(argv: string[]): CliArgs {
    const [, , command = 'help', ...rest] = argv
    const flags: Record<string, string | boolean> = {}
    for (let i = 0; i < rest.length; i += 1) {
        const arg = rest[i]
        if (!arg.startsWith('--')) continue
        const eqIdx = arg.indexOf('=')
        if (eqIdx !== -1) {
            flags[arg.slice(2, eqIdx)] = arg.slice(eqIdx + 1)
        } else {
            const key = arg.slice(2)
            const next = rest[i + 1]
            if (next && !next.startsWith('--')) {
                flags[key] = next
                i += 1
            } else {
                flags[key] = true
            }
        }
    }
    return { command, flags }
}

function getSemanticsWorkDir(): string {
    const dir = path.join(CONFIG_DIR, 'semantics')
    getDir(dir)
    return dir
}



function parseRawTaggedItems(fileContent: string): Array<Record<string, unknown>> {
    const trimmed = stripJsonFences(fileContent)
    if (!trimmed) return []

    // Try full JSON first (supports { items: [...] }, [...], or single object)
    try {
        const parsed = JSON.parse(trimmed)
        if (Array.isArray(parsed)) return parsed
        if (parsed && typeof parsed === 'object') {
            if (Array.isArray(parsed.items)) return parsed.items
            if (Array.isArray(parsed.tracks)) return parsed.tracks
            return [parsed]
        }
    } catch {
        // Fallback to JSONL (one JSON object per line)
    }

    const results: Array<Record<string, unknown>> = []
    for (const line of trimmed.split(/\r?\n/)) {
        const s = line.trim()
        if (!s) continue
        try {
            const obj = JSON.parse(s)
            if (Array.isArray(obj?.items)) {
                results.push(...obj.items)
            } else if (obj && typeof obj === 'object') {
                results.push(obj)
            }
        } catch (err) {
            console.warn('[semantics] Skipping malformed JSONL line:', s.slice(0, 80))
        }
    }
    return results
}

async function runExport(flags: Record<string, string | boolean>) {
    const batchSize = Math.max(1, Number(flags['batch-size'] || 25))
    const limit = flags.limit ? Math.max(1, Number(flags.limit)) : 0
    const force = Boolean(flags.force)
    const withLyrics = Boolean(flags['with-lyrics'])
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
    const includeManual = Boolean(flags['include-manual'])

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

        pendingTracks.push({
            musicId: music.id,
            title: music.title || '',
            artist: music.artist || '',
            ...(Array.isArray(music.artists) && music.artists.length > 1 ? { artists: music.artists } : {}),
            album: music.album || '',
            ...(music.year ? { year: music.year } : {}),
            ...(music.genre ? { rawGenre: music.genre } : {}),
            ...(lyricSnippet ? { lyricSnippet } : {}),
            metaHash,
        })

        if (limit > 0 && pendingTracks.length >= limit) {
            break
        }
    }

    const batches = buildAlbumGroupedBatches(pendingTracks, batchSize)
    const payload: SemanticExportPayload = {
        schemaVersion: SEMANTIC_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        totalTracks: pendingTracks.length,
        totalBatches: batches.length,
        batches,
    }

    getDir(path.dirname(outPath))
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf-8')

    console.log(
        `[semantics:export] Exported ${pendingTracks.length} tracks (${batches.length} batches, skipped ${skippedUpToDate} up-to-date, ${skippedManual} manual) -> ${outPath}`
    )
}



async function runTag(flags: Record<string, string | boolean>) {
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
        console.error(
            '[semantics:tag] Missing API key. Set LLM_API_KEY env var or pass --api-key=<key>.'
        )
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

    const exportPayload = JSON.parse(fs.readFileSync(inPath, 'utf-8')) as SemanticExportPayload
    const trackInputMap = new Map<string, SemanticExportTrackInput>()
    for (const batch of exportPayload.batches) {
        for (const t of batch.tracks) {
            trackInputMap.set(t.musicId, t)
        }
    }

    // Resume checkpoint: load already-written musicIds from outPath if present
    const doneIds = new Set<string>()
    if (fs.existsSync(outPath)) {
        const existingItems = parseRawTaggedItems(fs.readFileSync(outPath, 'utf-8'))
        for (const item of existingItems) {
            if (typeof item.musicId === 'string' && item.musicId) {
                doneIds.add(item.musicId)
            }
        }
    }

    const pendingBatches = exportPayload.batches
        .map((b) => ({
            ...b,
            tracks: b.tracks.filter((t) => !doneIds.has(t.musicId)),
        }))
        .filter((b) => b.tracks.length > 0)

    console.log(
        `[semantics:tag] Model=${model}, batches=${pendingBatches.length} (resumed ${doneIds.size} tracks), concurrency=${concurrency}`
    )

    getDir(path.dirname(outPath))
    let cursor = 0
    let okCount = 0
    let invalidCount = 0
    const recordsToImport: TrackSemanticsRecord[] = []

    const worker = async () => {
        while (cursor < pendingBatches.length) {
            const idx = cursor
            cursor += 1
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
                        console.warn(
                            `[semantics:tag] Invalid record for ${musicId}: ${validated.errors.join('; ')}`
                        )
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
                if (lines.length > 0) {
                    fs.appendFileSync(outPath, lines.join('\n') + '\n', 'utf-8')
                }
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
    console.log(
        `[semantics:tag] Done. Valid=${okCount}, Invalid/Skipped=${invalidCount}, Output=${outPath}`
    )

    if (autoImport && recordsToImport.length > 0) {
        const res = await trackSemanticsModel.bulkUpsert(recordsToImport, {
            preserveManual: !flags['overwrite-manual'],
        })
        console.log(
            `[semantics:tag] Auto-imported ${res.upserted} records (skipped ${res.skippedManual} manual) into trackSemanticsModel.`
        )
    }
}

async function runImport(flags: Record<string, string | boolean>) {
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
    const rawItems = parseRawTaggedItems(fs.readFileSync(inPath, 'utf-8'))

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
            console.warn(
                `[semantics:import] Rejected ${musicId} (${music.title}): ${validated.errors.join('; ')}`
            )
            continue
        }

        const recordModel =
            model || (typeof raw.model === 'string' && raw.model) || 'external-llm'
        const recordSource =
            raw.source === 'manual' || raw.source === 'fallback' ? raw.source : 'llm'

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

async function runStats() {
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
        for (const [g, count] of genres) {
            console.log(`  - ${g.padEnd(12)} ${count}`)
        }
    }
}

async function runPush(flags: Record<string, string | boolean>) {
    const baseUrl =
        (typeof flags.url === 'string' && flags.url.trim()) ||
        process.env.MUSIC_SERVER_URL ||
        'http://localhost:3000'
    const cookie =
        (typeof flags.cookie === 'string' && flags.cookie.trim()) ||
        process.env.MUSIC_SERVER_COOKIE ||
        ''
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

    const rawItems = parseRawTaggedItems(fs.readFileSync(inPath, 'utf-8'))
    if (rawItems.length === 0) {
        console.log('[semantics:push] No items found in input file.')
        return
    }

    const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/semantics/bulk-import`
    let totalUpserted = 0
    let totalSkippedManual = 0
    let totalSkippedMissing = 0
    let totalSkippedInvalid = 0

    for (let i = 0; i < rawItems.length; i += chunkSize) {
        const chunk = rawItems.slice(i, i + chunkSize)
        const resp = await axios.post(
            endpoint,
            {
                items: chunk,
                preserveManual,
                ...(model ? { model } : {}),
            },
            {
                headers: {
                    'Content-Type': 'application/json',
                    ...(cookie ? { Cookie: cookie } : {}),
                },
                timeout: 60_000,
            }
        )
        const d = resp.data || {}
        totalUpserted += Number(d.upserted ?? 0)
        totalSkippedManual += Number(d.skippedManual ?? 0)
        totalSkippedMissing += Number(d.skippedMissing ?? 0)
        totalSkippedInvalid += Number(d.skippedInvalid ?? 0)
        console.log(
            `[semantics:push] Chunk ${Math.floor(i / chunkSize) + 1}/${Math.ceil(
                rawItems.length / chunkSize
            )}: upserted=${d.upserted ?? 0}, skippedManual=${d.skippedManual ?? 0}, missing=${
                d.skippedMissing ?? 0
            }, invalid=${d.skippedInvalid ?? 0}`
        )
    }

    console.log(
        `[semantics:push] Done -> total=${rawItems.length}, upserted=${totalUpserted}, skippedManual=${totalSkippedManual}, missing=${totalSkippedMissing}, invalid=${totalSkippedInvalid}`
    )
}

async function runPull(flags: Record<string, string | boolean>) {
    const baseUrl =
        (typeof flags.url === 'string' && flags.url.trim()) ||
        process.env.MUSIC_SERVER_URL ||
        'http://localhost:3000'
    const cookie =
        (typeof flags.cookie === 'string' && flags.cookie.trim()) ||
        process.env.MUSIC_SERVER_COOKIE ||
        ''
    const status =
        typeof flags.status === 'string' && flags.status.trim()
            ? flags.status.trim()
            : 'untagged,stale'
    const batchSize = Math.max(1, Number(flags['batch-size'] || 25))
    const outPath =
        typeof flags.out === 'string'
            ? path.resolve(flags.out)
            : path.join(getSemanticsWorkDir(), 'remote-pending-batches.json')

    const statuses = status
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    const seenIds = new Set<string>()
    const pendingTracks: SemanticExportTrackInput[] = []

    for (const st of statuses) {
        for (let page = 1; page <= 200; page += 1) {
            const endpoint = `${baseUrl.replace(/\/+$/, '')}/api/semantics/tracks?status=${encodeURIComponent(st)}&page=${page}&limit=100`
            const resp = await axios.get(endpoint, {
                headers: {
                    Accept: 'application/json',
                    ...(cookie ? { Cookie: cookie } : {}),
                },
                timeout: 30_000,
            })
            const data = resp.data || {}
            const items = Array.isArray(data.items) ? data.items : []
            if (items.length === 0) break

            for (const entry of items) {
                const music = entry?.music
                if (!music?.id || seenIds.has(music.id)) continue
                seenIds.add(music.id)
                pendingTracks.push({
                    musicId: music.id,
                    title: music.title || '',
                    artist: music.artist || '',
                    ...(Array.isArray(music.artists) && music.artists.length > 1
                        ? { artists: music.artists }
                        : {}),
                    album: music.album || '',
                    ...(music.year ? { year: music.year } : {}),
                    ...(music.genre ? { rawGenre: music.genre } : {}),
                    metaHash: computeTrackMetaHash(music),
                })
            }
            if (page * 100 >= Number(data.total ?? 0)) break
        }
    }

    const batches = buildAlbumGroupedBatches(pendingTracks, batchSize)
    const payload: SemanticExportPayload = {
        schemaVersion: SEMANTIC_SCHEMA_VERSION,
        exportedAt: new Date().toISOString(),
        totalTracks: pendingTracks.length,
        totalBatches: batches.length,
        batches,
    }

    getDir(path.dirname(outPath))
    fs.writeFileSync(outPath, JSON.stringify(payload, null, 2), 'utf-8')
    console.log(
        `[semantics:pull] Pulled ${pendingTracks.length} tracks (status=${statuses.join(',')}, ${batches.length} batches) -> ${outPath}`
    )
}

function printHelp() {
    console.log(`Usage: ts-node scripts/semanticPipeline.ts <command> [options]

Commands:
  export   Export untagged/stale tracks grouped by album into JSON batches (local NeDB)
           Options: --batch-size=25 --limit=50 --with-lyrics --force --include-manual --out=<path>
  pull     Pull pending tracks from a running server via GET /api/semantics/tracks into JSON batches
           Env/Options: MUSIC_SERVER_URL / --url, MUSIC_SERVER_COOKIE / --cookie
                        --status=untagged,stale --batch-size=25 --out=<path>
  tag      Call an OpenAI-compatible LLM API on exported/pulled batches (supports resume)
           Env/Options: LLM_API_URL / --api-url, LLM_API_KEY / --api-key, LLM_MODEL / --model
                        --in=<path> --out=<path> --concurrency=2 --import --overwrite-manual
  import   Validate & upsert a JSON/JSONL tagged file into local trackSemanticsModel
           Options: --in=<path> --model=<name> --overwrite-manual
  push     Hot-push a JSON/JSONL tagged file to a running server via POST /api/semantics/bulk-import
           Env/Options: MUSIC_SERVER_URL / --url, MUSIC_SERVER_COOKIE / --cookie
                        --in=<path> --chunk-size=200 --model=<name> --overwrite-manual
  stats    Print semantic tagging coverage and genre distribution
`)
}

async function main() {
    const { command, flags } = parseArgs(process.argv)
    try {
        switch (command) {
            case 'export':
                await runExport(flags)
                break
            case 'pull':
                await runPull(flags)
                break
            case 'tag':
                await runTag(flags)
                break
            case 'import':
                await runImport(flags)
                break
            case 'push':
                await runPush(flags)
                break
            case 'stats':
                await runStats()
                break
            default:
                printHelp()
                break
        }
    } finally {
        libraryModel.stopAutocompaction()
        trackSemanticsModel.stopAutocompaction()
    }
}

void main()
