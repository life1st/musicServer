import Router from '@koa/router'
import { libraryModel } from '../../model/libraryModel'
import {
    classifyTrackSemanticStatus,
    trackSemanticsModel,
    type TrackSemanticStatus,
} from '../../model/trackSemanticsModel'
import { semanticsTagger, type SemanticTagJobScope } from '../../controller/semanticsTagger'
import {
    PRIMARY_GENRES,
    PRIMARY_GENRE_LABELS_ZH,
    SEMANTIC_ERAS,
    SEMANTIC_LANGUAGES,
    SEMANTIC_MOODS,
    SEMANTIC_SCENES,
    SEMANTIC_SCHEMA_VERSION,
    SUB_GENRES,
    SUB_GENRE_LABELS_ZH,
    VOCAL_TYPES,
    type TrackSemanticsRecord,
} from '../../types/semantics'
import type { Music } from '../../types/Music'
import { computeTrackMetaHash, validateAndNormalizeSemantics } from '../../utils/semantics'

export type SemanticTrackFilterStatus =
    | 'missing'
    | 'untagged'
    | 'low_confidence'
    | 'stale'
    | 'manual'
    | 'all'

export type SemanticTrackItemStatus = TrackSemanticStatus

const MOOD_LABELS_ZH: Record<string, string> = {
    chill: '松弛',
    melancholy: '忧郁',
    uplifting: '振奋',
    energetic: '高能',
    romantic: '浪漫',
    nostalgic: '怀旧',
    healing: '治愈',
    dreamy: '梦幻',
    intense: '激烈',
    dark: '暗黑',
    playful: '俏皮',
    epic: '史诗',
    lonely: '孤独',
    groovy: '律动',
}

const SCENE_LABELS_ZH: Record<string, string> = {
    late_night: '深夜',
    commute: '通勤',
    focus: '专注',
    workout: '运动',
    relax: '放松',
    driving: '驾驶',
    party: '派对',
    rainy_day: '雨天',
    morning: '晨间',
    sleep: '助眠',
}

const LANGUAGE_LABELS_ZH: Record<string, string> = {
    zh: '华语 / 国语',
    yue: '粤语',
    en: '英语',
    ja: '日语',
    ko: '韩语',
    instrumental: '纯音乐',
    other: '其他',
}

const VOCAL_LABELS_ZH: Record<string, string> = {
    male: '男声',
    female: '女声',
    duet: '男女对唱',
    group: '合唱 / 乐队',
    none: '无演唱 / 纯器乐',
}

function classifyTrackStatus(
    music: Music,
    sem: TrackSemanticsRecord | undefined
): SemanticTrackItemStatus {
    return classifyTrackSemanticStatus(music, sem)
}

const semanticsApiRoute = new Router({ prefix: '/semantics' })

semanticsApiRoute.get('/stats', async (ctx) => {
    const allMusics = await libraryModel.getMusicList(0, 100_000)
    const stats = await trackSemanticsModel.getCoverageStats(allMusics)
    const missingCount = stats.untaggedTracks + stats.lowConfidenceTracks + stats.staleTracks

    ctx.body = {
        stats: {
            ...stats,
            missingCount,
        },
        taxonomy: {
            primaryGenres: PRIMARY_GENRES.map((v) => ({
                value: v,
                label: PRIMARY_GENRE_LABELS_ZH[v] ?? v,
            })),
            subGenres: SUB_GENRES.map((v) => ({
                value: v,
                label: SUB_GENRE_LABELS_ZH[v] ?? v,
            })),
            moods: SEMANTIC_MOODS.map((v) => ({
                value: v,
                label: MOOD_LABELS_ZH[v] ?? v,
            })),
            scenes: SEMANTIC_SCENES.map((v) => ({
                value: v,
                label: SCENE_LABELS_ZH[v] ?? v,
            })),
            languages: SEMANTIC_LANGUAGES.map((v) => ({
                value: v,
                label: LANGUAGE_LABELS_ZH[v] ?? v,
            })),
            vocalTypes: VOCAL_TYPES.map((v) => ({
                value: v,
                label: VOCAL_LABELS_ZH[v] ?? v,
            })),
            eras: SEMANTIC_ERAS.map((v) => ({ value: v, label: v })),
        },
    }
})

semanticsApiRoute.get('/tracks', async (ctx) => {
    const statusRaw = typeof ctx.query.status === 'string' ? ctx.query.status.trim() : 'missing'
    const status: SemanticTrackFilterStatus =
        statusRaw === 'untagged' ||
        statusRaw === 'low_confidence' ||
        statusRaw === 'stale' ||
        statusRaw === 'manual' ||
        statusRaw === 'all'
            ? statusRaw
            : 'missing'
    const q = typeof ctx.query.q === 'string' ? ctx.query.q.trim().toLowerCase() : ''
    const page = Math.max(1, Math.floor(Number(ctx.query.page) || 1))
    const limit = Math.max(1, Math.min(100, Math.floor(Number(ctx.query.limit) || 30)))

    const [allMusics, semMap] = await Promise.all([
        libraryModel.getMusicList(0, 100_000),
        trackSemanticsModel.getAllMap(),
    ])

    const matched: Array<{
        music: Music
        semantics: TrackSemanticsRecord | null
        status: SemanticTrackItemStatus
    }> = []

    for (const music of allMusics) {
        if (q) {
            const haystack = `${music.title || ''} ${music.artist || ''} ${music.album || ''}`.toLowerCase()
            if (!haystack.includes(q)) continue
        }

        const sem = semMap.get(music.id)
        const itemStatus = classifyTrackStatus(music, sem)

        let include = false
        switch (status) {
            case 'missing':
                include =
                    itemStatus === 'untagged' ||
                    itemStatus === 'low_confidence' ||
                    itemStatus === 'stale'
                break
            case 'untagged':
                include = itemStatus === 'untagged'
                break
            case 'low_confidence':
                include = itemStatus === 'low_confidence'
                break
            case 'stale':
                include = itemStatus === 'stale'
                break
            case 'manual':
                include = itemStatus === 'manual'
                break
            case 'all':
                include = true
                break
        }

        if (include) {
            matched.push({
                music,
                semantics: sem ?? null,
                status: itemStatus,
            })
        }
    }

    const trackStatusSortPriority: Record<SemanticTrackItemStatus, number> = {
        untagged: 0,
        low_confidence: 1,
        stale: 2,
        manual: 3,
        ok: 4,
    }
    matched.sort((a, b) => {
        if (trackStatusSortPriority[a.status] !== trackStatusSortPriority[b.status]) {
            return trackStatusSortPriority[a.status] - trackStatusSortPriority[b.status]
        }
        return (a.music.artist || '').localeCompare(b.music.artist || '')
    })

    const total = matched.length
    const start = (page - 1) * limit
    const items = matched.slice(start, start + limit)

    ctx.body = {
        total,
        page,
        limit,
        items,
    }
})

semanticsApiRoute.put('/tracks/:musicId', async (ctx) => {
    const musicId = (ctx.params.musicId || '').trim()
    if (!musicId) {
        ctx.status = 400
        ctx.body = { error: 'musicId is required' }
        return
    }

    const music = await libraryModel.getMusic(musicId)
    if (!music) {
        ctx.status = 404
        ctx.body = { error: 'Track not found' }
        return
    }

    const body = (ctx.request.body || {}) as Record<string, unknown>
    const validated = validateAndNormalizeSemantics(
        {
            ...body,
            confidence: 1,
        },
        music.year
    )

    if (!validated.ok || !validated.value) {
        ctx.status = 400
        ctx.body = { error: validated.errors.join('; ') || 'Invalid semantics payload' }
        return
    }

    const now = Date.now()
    const record: TrackSemanticsRecord = {
        ...validated.value,
        musicId: music.id,
        metaHash: computeTrackMetaHash(music),
        schemaVersion: SEMANTIC_SCHEMA_VERSION,
        model: 'manual',
        source: 'manual',
        confidence: 1,
        taggedAt: now,
        updatedAt: now,
    }

    await trackSemanticsModel.upsert(record)
    ctx.body = {
        ok: true,
        semantics: record,
    }
})

semanticsApiRoute.delete('/tracks/:musicId', async (ctx) => {
    const musicId = (ctx.params.musicId || '').trim()
    if (!musicId) {
        ctx.status = 400
        ctx.body = { error: 'musicId is required' }
        return
    }
    const removed = await trackSemanticsModel.removeByMusicIds([musicId])
    ctx.body = { ok: true, removed }
})

semanticsApiRoute.post('/bulk-import', async (ctx) => {
    const body = (ctx.request.body || {}) as {
        items?: unknown
        preserveManual?: unknown
        model?: unknown
    }
    if (!Array.isArray(body.items) || body.items.length === 0) {
        ctx.status = 400
        ctx.body = { error: 'items must be a non-empty array' }
        return
    }
    if (body.items.length > 500) {
        ctx.status = 400
        ctx.body = { error: 'At most 500 items per bulk-import request; split into chunks' }
        return
    }

    const preserveManual = body.preserveManual !== false
    const defaultModel =
        typeof body.model === 'string' && body.model.trim() ? body.model.trim() : 'external-llm'

    const allMusics = await libraryModel.getMusicList(0, 100_000)
    const musicMap = new Map(allMusics.map((m) => [m.id, m]))
    const now = Date.now()

    const validRecords: TrackSemanticsRecord[] = []
    let skippedMissing = 0
    let skippedInvalid = 0
    const sampleErrors: string[] = []

    for (const entry of body.items) {
        if (!entry || typeof entry !== 'object') {
            skippedInvalid += 1
            continue
        }
        const raw = entry as Record<string, unknown>
        const musicId = typeof raw.musicId === 'string' ? raw.musicId.trim() : ''
        const music = musicMap.get(musicId)
        if (!music) {
            skippedMissing += 1
            continue
        }

        const validated = validateAndNormalizeSemantics(raw, music.year)
        if (!validated.ok || !validated.value) {
            skippedInvalid += 1
            if (sampleErrors.length < 20) {
                sampleErrors.push(`${musicId}: ${validated.errors.join('; ')}`)
            }
            continue
        }

        const recordModel =
            (typeof raw.model === 'string' && raw.model.trim()) || defaultModel
        const recordSource =
            raw.source === 'manual' || raw.source === 'fallback' ? raw.source : 'llm'

        validRecords.push({
            ...validated.value,
            musicId,
            metaHash:
                typeof raw.metaHash === 'string' && raw.metaHash.trim()
                    ? raw.metaHash.trim()
                    : computeTrackMetaHash(music),
            schemaVersion: SEMANTIC_SCHEMA_VERSION,
            model: recordModel,
            source: recordSource,
            taggedAt: typeof raw.taggedAt === 'number' ? raw.taggedAt : now,
            updatedAt: now,
        })
    }

    const { upserted, skippedManual } = await trackSemanticsModel.bulkUpsert(validRecords, {
        preserveManual,
    })

    ctx.body = {
        ok: true,
        totalReceived: body.items.length,
        upserted,
        skippedManual,
        skippedMissing,
        skippedInvalid,
        ...(sampleErrors.length > 0 ? { errors: sampleErrors } : {}),
    }
})

semanticsApiRoute.get('/auto-tag/status', async (ctx) => {
    ctx.body = semanticsTagger.getStatus()
})

semanticsApiRoute.post('/auto-tag/start', async (ctx) => {
    const body = (ctx.request.body || {}) as {
        scope?: unknown
        batchSize?: unknown
        concurrency?: unknown
        withLyrics?: unknown
        limit?: unknown
    }
    const scope: SemanticTagJobScope =
        body.scope === 'missing' ? 'missing' : 'untagged_stale'

    const res = await semanticsTagger.startJob({
        scope,
        batchSize: typeof body.batchSize === 'number' ? body.batchSize : undefined,
        concurrency: typeof body.concurrency === 'number' ? body.concurrency : undefined,
        withLyrics: Boolean(body.withLyrics),
        limit: typeof body.limit === 'number' ? body.limit : undefined,
    })

    if (!res.started && res.reason === 'missing_api_key') {
        ctx.status = 400
        ctx.body = {
            ok: false,
            reason: res.reason,
            error: '服务端未配置 LLM_API_KEY 环境变量，无法触发自动打标',
            status: res.status,
        }
        return
    }

    if (!res.started && res.reason === 'already_running') {
        ctx.status = 409
        ctx.body = {
            ok: false,
            reason: res.reason,
            error: '已有语义打标任务正在运行',
            status: res.status,
        }
        return
    }

    ctx.body = {
        ok: true,
        started: res.started,
        ...(res.reason ? { reason: res.reason } : {}),
        status: res.status,
    }
})

semanticsApiRoute.post('/auto-tag/cancel', async (ctx) => {
    const status = semanticsTagger.cancelJob()
    ctx.body = { ok: true, status }
})

export { semanticsApiRoute }
