import { createReadStream } from 'fs'
import fs from 'fs/promises'
import path from 'path'
import Router from '@koa/router'
import { library } from '../controller/library'
import { album } from '../controller/album'
import { UPLOAD_TMP_DIR } from '../utils/path'
import { uploader } from '../utils/uploadUtil'
import { artistUtil } from '../utils/artists'
import { isRawCoverQuery, resolveCoverFile } from '../utils/coverOptimize'
import {
    getInFlightTranscode,
    getTranscodeCachePath,
    getValidCachedTranscodeStat,
    isTranscodeQueryEnabled,
    shouldTranscodeToMp3,
    startStreamingTranscodeAndCache,
} from '../utils/transcode'

const fileRoute = new Router()
const COVER_CACHE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60

const MIME_BY_EXT: Record<string, string> = {
    '.mp3': 'audio/mpeg',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.webm': 'video/webm',
    '.aac': 'audio/aac',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.opus': 'audio/opus',
}

const getAudioContentType = (filePath?: string) => {
    const ext = filePath ? path.extname(filePath).toLowerCase() : ''
    return MIME_BY_EXT[ext] || 'audio/mpeg'
}

const parseByteRange = (rangeHeader: string, totalSize: number): { start: number; end: number } | null => {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
    if (!match) return null

    const [, startStr, endStr] = match
    let start: number
    let end: number

    if (startStr === '' && endStr === '') {
        return null
    } else if (startStr === '') {
        const suffixLength = Number.parseInt(endStr, 10)
        if (Number.isNaN(suffixLength) || suffixLength <= 0) return null
        start = Math.max(totalSize - suffixLength, 0)
        end = totalSize - 1
    } else {
        start = Number.parseInt(startStr, 10)
        end = endStr === '' ? totalSize - 1 : Math.min(Number.parseInt(endStr, 10), totalSize - 1)
    }

    if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start >= totalSize || start > end) {
        return null
    }
    return { start, end }
}

const bindResponseStreamCleanup = (ctx: any, stream: ReturnType<typeof createReadStream>) => {
    const cleanup = () => {
        if (!stream.destroyed) stream.destroy()
    }
    const response = ctx.res
    response.once('close', cleanup)
    response.once('error', cleanup)
    stream.once('error', cleanup)
}

const musicFileHandler = async ctx => {
    const { id } = ctx.params
    const { music } = await library.getMusic(id, { needStream: false }) || {}
    if (!music?.path) {
        ctx.throw(404, 'music not found')
        return
    }

    let fileStat
    try {
        fileStat = await fs.stat(music.path)
    } catch {
        ctx.throw(404, 'music file missing on disk')
        return
    }

    const rangeHeader = ctx.headers.range as string | undefined
    const isHead = ctx.method.toUpperCase() === 'HEAD'
    const transcodeRequested = isTranscodeQueryEnabled(ctx.query?.transcode)

    let targetPath = music.path
    let targetStat = fileStat
    let contentType = getAudioContentType(music.path)
    let transcodeHeader: string | null = null

    if (shouldTranscodeToMp3(music.path, fileStat.size, transcodeRequested)) {
        const cachePath = getTranscodeCachePath(music.path)
        const cachedStat = await getValidCachedTranscodeStat(cachePath, fileStat.mtimeMs)
        if (cachedStat) {
            targetPath = cachePath
            targetStat = cachedStat
            contentType = 'audio/mpeg'
            transcodeHeader = 'hit'
        } else if (isHead) {
            ctx.status = 200
            ctx.set('Content-Type', 'audio/mpeg')
            ctx.set('Accept-Ranges', 'none')
            ctx.set('Cache-Control', 'no-store')
            ctx.set('X-Transcode-Cache', 'miss')
            return
        } else {
            const inFlight = getInFlightTranscode(cachePath)
            if (!inFlight) {
                try {
                    const session = await startStreamingTranscodeAndCache(music.path, cachePath)
                    ctx.status = 200
                    ctx.set('Content-Type', 'audio/mpeg')
                    ctx.set('Accept-Ranges', 'none')
                    ctx.set('Cache-Control', 'no-store')
                    ctx.set('X-Transcode-Cache', 'stream-miss')
                    const cleanup = () => session.detachClient()
                    ctx.res.once('close', cleanup)
                    ctx.res.once('error', cleanup)
                    session.stream.once('error', cleanup)
                    if (ctx.req.destroyed || ctx.res.destroyed || ctx.res.writableEnded) {
                        cleanup()
                    }
                    ctx.body = session.stream
                    return
                } catch (err) {
                    console.warn(`[transcode] streaming failed for ${music.path}, falling back to original:`, err)
                }
            } else {
                try {
                    await inFlight
                    const readyStat = await getValidCachedTranscodeStat(cachePath, fileStat.mtimeMs)
                    if (readyStat) {
                        targetPath = cachePath
                        targetStat = readyStat
                        contentType = 'audio/mpeg'
                        transcodeHeader = 'waited-hit'
                    }
                } catch (err) {
                    console.warn(`[transcode] file transcode failed for ${music.path}, falling back to original:`, err)
                }
            }
        }
    }

    const totalSize = targetStat.size
    const etag = `W/"${totalSize}-${Math.floor(targetStat.mtimeMs)}"`
    const lastModified = targetStat.mtime.toUTCString()

    ctx.set('Content-Type', contentType)
    ctx.set('Accept-Ranges', 'bytes')
    ctx.set('ETag', etag)
    ctx.set('Last-Modified', lastModified)
    ctx.set('Cache-Control', 'private, max-age=3600')
    if (transcodeHeader) {
        ctx.set('X-Transcode-Cache', transcodeHeader)
    }

    if (!rangeHeader && ctx.fresh) {
        ctx.status = 304
        return
    }

    if (rangeHeader) {
        const parsed = parseByteRange(rangeHeader, totalSize)
        if (!parsed) {
            ctx.status = 416
            ctx.set('Content-Range', `bytes */${totalSize}`)
            return
        }

        const { start, end } = parsed
        const chunkSize = end - start + 1
        ctx.status = 206
        ctx.set('Content-Range', `bytes ${start}-${end}/${totalSize}`)
        ctx.set('Content-Length', String(chunkSize))
        if (isHead) {
            return
        }

        const stream = createReadStream(targetPath, { start, end })
        bindResponseStreamCleanup(ctx, stream)
        ctx.body = stream
        return
    }

    ctx.status = 200
    ctx.set('Content-Length', String(totalSize))
    if (isHead) {
        return
    }

    const stream = createReadStream(targetPath)
    bindResponseStreamCleanup(ctx, stream)
    ctx.body = stream
}

const serveCoverFile = async (ctx: any, coverPath: string | null) => {
    if (!coverPath) {
        ctx.status = 404
        return
    }
    const rawRequested = isRawCoverQuery(ctx.query?.raw ?? ctx.query?.original)
    const resolved = await resolveCoverFile(coverPath, { raw: rawRequested })
    if (!resolved) {
        ctx.status = 404
        return
    }

    const etag = `W/"${resolved.stat.size}-${Math.floor(resolved.stat.mtimeMs)}"`
    ctx.set('Content-Type', resolved.contentType)
    ctx.set('Cache-Control', `max-age=${COVER_CACHE_MAX_AGE_SECONDS}`)
    ctx.set('ETag', etag)
    ctx.set('Last-Modified', resolved.stat.mtime.toUTCString())
    ctx.set('X-Cover-Cache', resolved.cacheStatus)

    if (ctx.fresh) {
        ctx.status = 304
        return
    }

    ctx.set('Content-Length', String(resolved.stat.size))
    const stream = createReadStream(resolved.filePath)
    bindResponseStreamCleanup(ctx, stream)
    ctx.body = stream
}

const albumCoverFileHandler = async ctx => {
    const { albumId } = ctx.params
    const coverPath = await album.getCoverPath(albumId)
    await serveCoverFile(ctx, coverPath)
}

const artistCoverFileHandler = async ctx => {
    const { name } = ctx.params
    const coverPath = await artistUtil.getCoverPath(name)
    await serveCoverFile(ctx, coverPath)
}

fileRoute
.get('/music/:id', musicFileHandler)
.head('/music/:id', musicFileHandler)
.get('/album_cover/:albumId', albumCoverFileHandler)
.get('/artist_cover/:name', artistCoverFileHandler)
.post('/cover', async ctx => {
    try {
        const result = await uploader({
            uploadFolder: UPLOAD_TMP_DIR,
            req: ctx.req
        })
        if (!result.success) {
            ctx.status = result.statusCode || 400
            ctx.body = { success: false, msg: result.msg }
            return
        }
        ctx.body = { success: true, msg: '', filename: result.filename }
    } catch (err) {
        console.error('[upload] cover upload failed:', err)
        ctx.status = 500
        ctx.body = { success: false, msg: 'upload failed.' }
    }
})
export { fileRoute, musicFileHandler, albumCoverFileHandler, artistCoverFileHandler }
