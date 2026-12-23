import crypto from 'crypto'
import axios from 'axios'
import { libraryModel } from '../model/libraryModel'
import {
    classifyTrackSemanticStatus,
    trackSemanticsModel,
    type TrackSemanticsModel,
} from '../model/trackSemanticsModel'
import { readCachedLyric, readSidecarLyric } from '../utils/lyrics'
import type { Music } from '../types/Music'
import {
    SEMANTIC_SCHEMA_VERSION,
    type SemanticExportBatch,
    type SemanticExportTrackInput,
    type TrackSemanticsRecord,
} from '../types/semantics'
import {
    buildAlbumGroupedBatches,
    buildTaggingSystemPrompt,
    buildTaggingUserPrompt,
    computeTrackMetaHash,
    extractLyricSnippet,
    validateAndNormalizeSemantics,
} from '../utils/semantics'

export type SemanticTagJobPhase = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled'
export type SemanticTagJobScope = 'untagged_stale' | 'missing'

export interface SemanticTagJobStatus {
    phase: SemanticTagJobPhase
    jobId: string | null
    configured: boolean
    model: string
    scope: SemanticTagJobScope
    startedAt: number | null
    finishedAt: number | null
    totalTracks: number
    totalBatches: number
    completedBatches: number
    upserted: number
    skippedManual: number
    invalidCount: number
    failedBatches: number
    lastMessage: string
    error: string | null
}

export interface StartAutoTagOptions {
    scope?: SemanticTagJobScope
    batchSize?: number
    concurrency?: number
    withLyrics?: boolean
    limit?: number
}

export interface LlmBatchCallParams {
    apiUrl: string
    apiKey: string
    model: string
    batch: SemanticExportBatch
    signal?: AbortSignal
}

export type LlmBatchFetcher = (
    params: LlmBatchCallParams
) => Promise<Array<Record<string, unknown>>>

export function stripJsonFences(raw: string): string {
    const trimmed = raw.trim()
    const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
    return match ? match[1].trim() : trimmed
}

export async function callLlmForBatch(
    params: LlmBatchCallParams
): Promise<Array<Record<string, unknown>>> {
    const { apiUrl, apiKey, model, batch, signal } = params
    const endpoint = apiUrl.replace(/\/+$/, '').endsWith('/chat/completions')
        ? apiUrl.replace(/\/+$/, '')
        : `${apiUrl.replace(/\/+$/, '')}/chat/completions`

    const body = {
        model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
            { role: 'system', content: buildTaggingSystemPrompt() },
            { role: 'user', content: buildTaggingUserPrompt(batch) },
        ],
    }

    let lastErr: unknown
    for (let attempt = 1; attempt <= 3; attempt += 1) {
        if (signal?.aborted) {
            throw new Error('Auto-tagging job cancelled')
        }
        try {
            const resp = await axios.post(endpoint, body, {
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${apiKey}`,
                },
                timeout: 120_000,
                signal,
            })
            const content: string = resp.data?.choices?.[0]?.message?.content ?? ''
            if (!content) {
                throw new Error('Empty completion content from LLM')
            }
            const parsed = JSON.parse(stripJsonFences(content))
            if (Array.isArray(parsed)) return parsed
            if (Array.isArray(parsed?.items)) return parsed.items
            throw new Error('LLM JSON missing "items" array')
        } catch (err) {
            lastErr = err
            if (signal?.aborted) {
                throw new Error('Auto-tagging job cancelled')
            }
            if (attempt < 3) {
                const delayMs = attempt * 1500
                console.warn(
                    `[semantics:tag] Batch ${batch.batchId} attempt ${attempt}/3 failed: ${
                        err instanceof Error ? err.message : String(err)
                    }. Retrying in ${delayMs}ms...`
                )
                await new Promise((r) => setTimeout(r, delayMs))
            }
        }
    }
    throw lastErr
}

export async function collectPendingSemanticTracks(params: {
    allMusics: Music[]
    existingMap: Map<string, TrackSemanticsRecord>
    scope: SemanticTagJobScope
    withLyrics?: boolean
    limit?: number
}): Promise<{
    pendingTracks: SemanticExportTrackInput[]
    skippedManual: number
}> {
    const { allMusics, existingMap, scope, withLyrics = false, limit = 0 } = params
    const pendingTracks: SemanticExportTrackInput[] = []
    let skippedManual = 0

    for (const music of allMusics) {
        if (!music.id) continue
        const existing = existingMap.get(music.id)
        const status = classifyTrackSemanticStatus(music, existing)

        if (status === 'manual') {
            skippedManual += 1
            continue
        }

        const shouldInclude =
            scope === 'missing'
                ? status === 'untagged' || status === 'stale' || status === 'low_confidence'
                : status === 'untagged' || status === 'stale'

        if (!shouldInclude) continue

        let lyricSnippet = ''
        if (withLyrics && music.path) {
            const rawLrc =
                (await readCachedLyric(music.path)) || (await readSidecarLyric(music.path)) || ''
            if (rawLrc) {
                lyricSnippet = extractLyricSnippet(rawLrc, 4, 160)
            }
        }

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
            ...(lyricSnippet ? { lyricSnippet } : {}),
            metaHash: computeTrackMetaHash(music),
        })

        if (limit > 0 && pendingTracks.length >= limit) {
            break
        }
    }

    return { pendingTracks, skippedManual }
}

interface TaggerDeps {
    getMusicList: () => Promise<Music[]>
    semanticsModel: TrackSemanticsModel
    llmFetcher: LlmBatchFetcher
    getEnv: () => { apiUrl: string; apiKey: string; model: string }
}

export class SemanticsTaggerService {
    private deps: TaggerDeps
    private status: SemanticTagJobStatus
    private abortController: AbortController | null = null
    private runningPromise: Promise<void> | null = null

    constructor(deps?: Partial<TaggerDeps>) {
        this.deps = {
            getMusicList: deps?.getMusicList ?? (() => libraryModel.getMusicList(0, 100_000)),
            semanticsModel: deps?.semanticsModel ?? trackSemanticsModel,
            llmFetcher: deps?.llmFetcher ?? callLlmForBatch,
            getEnv:
                deps?.getEnv ??
                (() => ({
                    apiUrl: (process.env.LLM_API_URL || 'https://api.openai.com/v1').trim(),
                    apiKey: (process.env.LLM_API_KEY || '').trim(),
                    model: (process.env.LLM_MODEL || 'gpt-4o-mini').trim(),
                })),
        }

        const env = this.deps.getEnv()
        this.status = {
            phase: 'idle',
            jobId: null,
            configured: Boolean(env.apiKey),
            model: env.model,
            scope: 'untagged_stale',
            startedAt: null,
            finishedAt: null,
            totalTracks: 0,
            totalBatches: 0,
            completedBatches: 0,
            upserted: 0,
            skippedManual: 0,
            invalidCount: 0,
            failedBatches: 0,
            lastMessage: '',
            error: null,
        }
    }

    getStatus(): SemanticTagJobStatus {
        const env = this.deps.getEnv()
        return {
            ...this.status,
            configured: Boolean(env.apiKey),
            model: this.status.phase === 'running' ? this.status.model : env.model,
        }
    }

    async waitForIdle(): Promise<void> {
        if (this.runningPromise) {
            await this.runningPromise
        }
    }

    async startJob(options: StartAutoTagOptions = {}): Promise<{
        started: boolean
        reason?: 'already_running' | 'missing_api_key' | 'no_pending_tracks'
        status: SemanticTagJobStatus
    }> {
        if (this.status.phase === 'running') {
            return {
                started: false,
                reason: 'already_running',
                status: this.getStatus(),
            }
        }

        const env = this.deps.getEnv()
        if (!env.apiKey) {
            return {
                started: false,
                reason: 'missing_api_key',
                status: this.getStatus(),
            }
        }

        const scope: SemanticTagJobScope =
            options.scope === 'missing' ? 'missing' : 'untagged_stale'
        const batchSize = Math.max(1, Math.min(50, Math.floor(options.batchSize ?? 25)))
        const concurrency = Math.max(1, Math.min(5, Math.floor(options.concurrency ?? 2)))
        const withLyrics = Boolean(options.withLyrics)
        const limit =
            typeof options.limit === 'number' && options.limit > 0
                ? Math.floor(options.limit)
                : 0

        const [allMusics, existingMap] = await Promise.all([
            this.deps.getMusicList(),
            this.deps.semanticsModel.getAllMap(),
        ])

        const { pendingTracks } = await collectPendingSemanticTracks({
            allMusics,
            existingMap,
            scope,
            withLyrics,
            limit,
        })

        const now = Date.now()
        if (pendingTracks.length === 0) {
            this.status = {
                ...this.getStatus(),
                phase: 'completed',
                jobId: null,
                scope,
                startedAt: now,
                finishedAt: now,
                totalTracks: 0,
                totalBatches: 0,
                completedBatches: 0,
                upserted: 0,
                skippedManual: 0,
                invalidCount: 0,
                failedBatches: 0,
                lastMessage: '当前没有需要补齐的曲目',
                error: null,
            }
            return {
                started: false,
                reason: 'no_pending_tracks',
                status: this.getStatus(),
            }
        }

        const batches = buildAlbumGroupedBatches(pendingTracks, batchSize)
        const jobId = `sem_${crypto.randomBytes(4).toString('hex')}`
        const abortController = new AbortController()
        this.abortController = abortController

        this.status = {
            phase: 'running',
            jobId,
            configured: true,
            model: env.model,
            scope,
            startedAt: now,
            finishedAt: null,
            totalTracks: pendingTracks.length,
            totalBatches: batches.length,
            completedBatches: 0,
            upserted: 0,
            skippedManual: 0,
            invalidCount: 0,
            failedBatches: 0,
            lastMessage: `已启动，共 ${pendingTracks.length} 首（${batches.length} 批）`,
            error: null,
        }

        const trackInputMap = new Map<string, SemanticExportTrackInput>()
        for (const t of pendingTracks) {
            trackInputMap.set(t.musicId, t)
        }

        this.runningPromise = this.runBatches({
            batches,
            trackInputMap,
            apiUrl: env.apiUrl,
            apiKey: env.apiKey,
            model: env.model,
            concurrency,
            signal: abortController.signal,
        })

        return {
            started: true,
            status: this.getStatus(),
        }
    }

    cancelJob(): SemanticTagJobStatus {
        if (this.status.phase === 'running' && this.abortController) {
            this.abortController.abort()
            this.status.lastMessage = '正在停止当前任务...'
        }
        return this.getStatus()
    }

    private async runBatches(params: {
        batches: SemanticExportBatch[]
        trackInputMap: Map<string, SemanticExportTrackInput>
        apiUrl: string
        apiKey: string
        model: string
        concurrency: number
        signal: AbortSignal
    }): Promise<void> {
        const { batches, trackInputMap, apiUrl, apiKey, model, concurrency, signal } = params
        let cursor = 0

        const worker = async () => {
            while (cursor < batches.length) {
                if (signal.aborted) break
                const idx = cursor
                cursor += 1
                const batch = batches[idx]

                try {
                    const rawItems = await this.deps.llmFetcher({
                        apiUrl,
                        apiKey,
                        model,
                        batch,
                        signal,
                    })
                    if (signal.aborted) break

                    const now = Date.now()
                    const batchRecords: TrackSemanticsRecord[] = []
                    let batchInvalid = 0

                    for (const raw of rawItems) {
                        const musicId = typeof raw.musicId === 'string' ? raw.musicId.trim() : ''
                        const input = trackInputMap.get(musicId)
                        if (!musicId || !input) {
                            batchInvalid += 1
                            continue
                        }
                        const validated = validateAndNormalizeSemantics(raw, input.year)
                        if (!validated.ok || !validated.value) {
                            batchInvalid += 1
                            continue
                        }
                        batchRecords.push({
                            ...validated.value,
                            musicId,
                            metaHash: input.metaHash,
                            schemaVersion: SEMANTIC_SCHEMA_VERSION,
                            model,
                            source: 'llm',
                            taggedAt: now,
                            updatedAt: now,
                        })
                    }

                    if (batchRecords.length > 0) {
                        const res = await this.deps.semanticsModel.bulkUpsert(batchRecords, {
                            preserveManual: true,
                        })
                        this.status.upserted += res.upserted
                        this.status.skippedManual += res.skippedManual
                    }

                    this.status.invalidCount += batchInvalid
                    this.status.completedBatches += 1
                    this.status.lastMessage = `已完成 ${this.status.completedBatches} / ${this.status.totalBatches} 批 · 已写入 ${this.status.upserted} 首`
                } catch (err) {
                    if (signal.aborted) break
                    this.status.failedBatches += 1
                    this.status.completedBatches += 1
                    const errMsg = err instanceof Error ? err.message : String(err)
                    this.status.error = errMsg
                    this.status.lastMessage = `第 ${idx + 1} 批失败（${errMsg}），继续处理其余批次`
                    console.error(`[semantics:auto-tag] Batch ${batch.batchId} failed:`, errMsg)
                }
            }
        }

        try {
            await Promise.all(Array.from({ length: concurrency }, () => worker()))
            this.status.finishedAt = Date.now()
            if (signal.aborted) {
                this.status.phase = 'cancelled'
                this.status.lastMessage = `已停止，本次已写入 ${this.status.upserted} 首`
            } else if (this.status.failedBatches > 0 && this.status.upserted === 0) {
                this.status.phase = 'failed'
                this.status.lastMessage = `打标失败（${this.status.failedBatches} 批失败）：${this.status.error || '未知错误'}`
            } else {
                this.status.phase = 'completed'
                this.status.lastMessage =
                    this.status.failedBatches > 0
                        ? `完成：写入 ${this.status.upserted} 首，${this.status.failedBatches} 批失败`
                        : `完成：成功写入 ${this.status.upserted} 首`
            }
        } catch (err) {
            this.status.finishedAt = Date.now()
            this.status.phase = 'failed'
            this.status.error = err instanceof Error ? err.message : String(err)
            this.status.lastMessage = `打标异常终止：${this.status.error}`
        } finally {
            this.abortController = null
            this.runningPromise = null
        }
    }
}

export const semanticsTagger = new SemanticsTaggerService()
