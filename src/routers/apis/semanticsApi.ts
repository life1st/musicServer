import Router from '@koa/router'
import { libraryModel } from '../../model/libraryModel'
import { trackSemanticsModel } from '../../model/trackSemanticsModel'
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

export type SemanticTrackItemStatus = 'untagged' | 'low_confidence' | 'stale' | 'manual' | 'ok'

const MOOD_LABELS_ZH: Record<string, string> = {
    uplifting: '振奋',
    healing: '治愈',
    romantic: '浪漫',
    melancholy: '忧郁',
    nostalgic: '怀旧',
    chill: '松弛',
    energetic: '高能',
    intense: '激烈',
    dreamy: '梦幻',
    dark: '暗黑',
    peaceful: '宁静',
    epic: '史诗',
    playful: '俏皮',
    lonely: '孤独',
}

const SCENE_LABELS_ZH: Record<string, string> = {
    commute: '通勤',
    driving: '驾驶',
    study: '学习',
    focus: '专注',
    workout: '运动',
    late_night: '深夜',
    relax: '放松',
    party: '派对',
    sleep: '助眠',
    rainy_day: '雨天',
}

const LANGUAGE_LABELS_ZH: Record<string, string> = {
    zh: '中文',
    en: '英语',
    ja: '日语',
    ko: '韩语',
    instrumental: '纯音乐',
    mixed: '多语混合',
    other: '其他',
}

const VOCAL_LABELS_ZH: Record<string, string> = {
    male: '男声',
    female: '女声',
    duet: '男女对唱',
    group: '合唱 / 乐队',
    instrumental: '无演唱 / 纯器乐',
}

function classifyTrackStatus(
    music: Music,
    sem: TrackSemanticsRecord | undefined
): SemanticTrackItemStatus {
    if (!sem) return 'untagged'
    if (sem.source === 'manual') return 'manual'
    if (sem.confidence < 0.5) return 'low_confidence'
    const expectedHash = computeTrackMetaHash(music)
    if (sem.metaHash !== expectedHash) return 'stale'
    return 'ok'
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

    // Prioritize untagged -> low_confidence -> stale -> manual -> ok
    const priority: Record<SemanticTrackItemStatus, number> = {
        untagged: 0,
        low_confidence: 1,
        stale: 2,
        manual: 3,
        ok: 4,
    }
    matched.sort((a, b) => {
        if (priority[a.status] !== priority[b.status]) {
            return priority[a.status] - priority[b.status]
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

export { semanticsApiRoute }
