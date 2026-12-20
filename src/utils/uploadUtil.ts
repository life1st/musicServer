import crypto from 'crypto'
import path from 'path'
import fs from 'fs/promises'
import { createWriteStream } from 'fs'
import type { IncomingMessage } from 'http'
import busboy from 'busboy'
import { getDir } from './file'
import { isPathInsideDir } from './security'

export const ALLOWED_IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif'])

export interface UploadResult {
    success: boolean;
    msg: string;
    filename?: string;
    statusCode?: number;
}

const unlinkQuietly = async (filePath?: string | null) => {
    if (!filePath) return
    try {
        await fs.unlink(filePath)
    } catch {
        // ignore cleanup failure
    }
}

export const uploader = async (conf: {
    limitSize?: number;
    uploadFolder: string;
    delay?: number;
    req: IncomingMessage;
    allowedExtensions?: Set<string>;
}): Promise<UploadResult> => {
    const {
        limitSize = 1024 * 1024,
        delay = 10_000,
        uploadFolder,
        req,
        allowedExtensions = ALLOWED_IMAGE_EXTENSIONS,
    } = conf

    if (!uploadFolder) {
        return {
            success: false,
            msg: 'upload folder is not configured.',
            statusCode: 500,
        }
    }

    getDir(uploadFolder)

    const rawContentLength = req.headers['content-length']
    if (rawContentLength !== undefined) {
        const contentLength = Number(rawContentLength)
        if (Number.isFinite(contentLength) && contentLength > limitSize) {
            return {
                success: false,
                msg: 'file size exceeds limit.',
                statusCode: 413,
            }
        }
    }

    let bb: ReturnType<typeof busboy>
    try {
        bb = busboy({
            headers: req.headers,
            limits: {
                fileSize: limitSize,
                files: 1,
            },
        })
    } catch {
        return {
            success: false,
            msg: 'invalid multipart upload headers.',
            statusCode: 400,
        }
    }

    return await new Promise<UploadResult>((resolve) => {
        let settled = false
        let hasFile = false
        let savedPath: string | null = null
        let savedFilename: string | null = null
        let writePromise: Promise<void> | null = null
        let timer: NodeJS.Timeout | null = null

        const finish = (res: UploadResult) => {
            if (settled) return
            settled = true
            if (timer) {
                clearTimeout(timer)
                timer = null
            }
            req.unpipe(bb)
            resolve(res)
        }

        timer = setTimeout(async () => {
            await unlinkQuietly(savedPath)
            finish({
                success: false,
                msg: 'upload timeout.',
                statusCode: 408,
            })
        }, delay)
        timer.unref?.()

        bb.on('error', async () => {
            await unlinkQuietly(savedPath)
            finish({
                success: false,
                msg: 'upload parse error.',
                statusCode: 400,
            })
        })

        bb.on('filesLimit', () => {
            // Only the first file is accepted; remaining files are ignored by busboy.
        })

        bb.on('file', (_name, file, info) => {
            hasFile = true
            const rawName = info?.filename || ''
            const safeExt = path.extname(path.basename(rawName)).toLowerCase()
            if (!allowedExtensions.has(safeExt)) {
                file.resume()
                finish({
                    success: false,
                    msg: 'unsupported file type.',
                    statusCode: 400,
                })
                return
            }

            const safeFilename = `${crypto.randomUUID()}${safeExt}`
            const filepath = path.resolve(uploadFolder, safeFilename)
            if (!isPathInsideDir(uploadFolder, filepath)) {
                file.resume()
                finish({
                    success: false,
                    msg: 'invalid target path.',
                    statusCode: 400,
                })
                return
            }

            savedPath = filepath
            savedFilename = safeFilename
            let limitExceeded = false
            let streamFailed = false

            const writeStream = createWriteStream(filepath, { flags: 'wx' })

            writePromise = new Promise<void>((resWrite) => {
                writeStream.once('finish', () => resWrite())
                writeStream.once('close', () => resWrite())
                writeStream.once('error', () => {
                    streamFailed = true
                    resWrite()
                })
            })

            file.on('limit', () => {
                limitExceeded = true
                writeStream.destroy()
                void unlinkQuietly(filepath)
                finish({
                    success: false,
                    msg: 'file size exceeds limit.',
                    statusCode: 413,
                })
            })

            file.on('error', () => {
                streamFailed = true
                writeStream.destroy()
                void unlinkQuietly(filepath)
                finish({
                    success: false,
                    msg: 'file stream error.',
                    statusCode: 400,
                })
            })

            writeStream.on('error', () => {
                streamFailed = true
                file.unpipe(writeStream)
                file.resume()
                void unlinkQuietly(filepath)
                finish({
                    success: false,
                    msg: 'failed to write uploaded file.',
                    statusCode: 500,
                })
            })

            file.pipe(writeStream)

            file.once('end', () => {
                if (limitExceeded || streamFailed) {
                    writeStream.destroy()
                }
            })
        })

        bb.on('close', async () => {
            if (settled) return
            if (!hasFile || !savedFilename) {
                finish({
                    success: false,
                    msg: 'no file uploaded.',
                    statusCode: 400,
                })
                return
            }
            if (writePromise) {
                await writePromise
            }
            if (settled) return
            finish({
                success: true,
                msg: '',
                filename: savedFilename,
                statusCode: 200,
            })
        })

        req.pipe(bb)
    })
}
