import { createReadStream } from 'fs'
import child_process, { ChildProcess } from 'child_process'
import os from 'os'
import path from 'path'
import { MUSIC_DIR } from '../utils/path'
import { updateMusicID3 } from '../utils/file'
import { getMusicData } from '../utils/music'
import { libraryModel } from '../model/libraryModel'
import { albumModel } from '../model/albumModel'
import { playlistModel } from '../model/playlistModel'
import { album as albumController } from './album'
import { Music } from '../types/Music'
import { RESP_STATE } from '../shareCommon/consts'
import { excludeProps, filterExistProps } from '../utils/obj'
import { artistUtil } from '../utils/artists'
import { deleteCachedLyric } from '../utils/lyrics'

const DEFAULT_SCAN_IGNORE = ['._', 'streams', 'thumb', 'Recycle', '@eaDir', '.DS_Store']

const getScanIgnoreKeywords = (): string[] => {
    const raw = process.env.MUSIC_SERVER_SCAN_IGNORE
    if (!raw) return DEFAULT_SCAN_IGNORE
    const parsed = raw.split(',').map(s => s.trim()).filter(Boolean)
    return parsed.length > 0 ? parsed : DEFAULT_SCAN_IGNORE
}

interface ScanDirMessage {
    ok: boolean;
    dir: string;
    dirs: string[];
    musicFiles: string[];
    error?: string;
}

interface MusicMetaMessage {
    ok: boolean;
    path: string;
    music?: Music;
    error?: string;
}

class Library {
    isScanning = false
    scanningQueue: string[] = []
    finishCount = 0

    async scanMulticore(config: {
        skipExist?: boolean;
        skipDeleted?: boolean;
    } = {}) {
        const { skipExist = true, skipDeleted = true } = config || {}
        const startTime = Date.now()
        const ignoreKeywords = getScanIgnoreKeywords()
        const musicProcessCount = Math.max(os.cpus().length - 1, 1)
        const scanDirScript = path.resolve('dist/scanDir.js')
        const getMusicMetaScript = path.resolve('dist/getMusicMeta.js')

        this.scanningQueue = []
        this.finishCount = 0

        let scanDone = false
        let cleaned = false
        let scanDirs: string[] = [MUSIC_DIR]
        let scanProcess: ChildProcess | null = null
        const workers: Array<ChildProcess | null> = []
        const workerTasks: Array<string | null> = Array(musicProcessCount).fill(null)

        const killChild = (child: ChildProcess | null) => {
            if (!child || child.killed) return
            try {
                child.removeAllListeners()
                child.kill('SIGTERM')
            } catch {
                // ignore kill error
            }
        }

        const cleanup = () => {
            if (cleaned) return
            cleaned = true
            killChild(scanProcess)
            scanProcess = null
            for (let i = 0; i < workers.length; i++) {
                killChild(workers[i])
                workers[i] = null
                workerTasks[i] = null
            }
            this.scanningQueue = []
            this.isScanning = false
        }

        const tryFinish = () => {
            if (cleaned) return
            const allIdle = workerTasks.every(task => task === null)
            const noAliveWorkers = workers.every(w => w === null)
            if (scanDone && this.scanningQueue.length === 0 && (allIdle || noAliveWorkers)) {
                console.log(
                    `scan finish. ${musicProcessCount} workers, ${this.finishCount} processed, Time: ${((Date.now() - startTime) / 1000).toFixed(2)}s`
                )
                cleanup()
            }
        }

        const dispatchIdleWorkers = () => {
            if (cleaned) return
            for (let i = 0; i < workers.length; i++) {
                const worker = workers[i]
                if (!worker || workerTasks[i] !== null || this.scanningQueue.length === 0) {
                    continue
                }
                const nextPath = this.scanningQueue.pop() as string
                workerTasks[i] = nextPath
                try {
                    worker.send(nextPath)
                } catch (err) {
                    console.warn('[scan] failed to send task to worker:', nextPath, err)
                    workerTasks[i] = null
                    workers[i] = null
                    this.scanningQueue.push(nextPath)
                }
            }
        }

        const bindWorker = (worker: ChildProcess, idx: number) => {
            worker.on('message', async (msg: MusicMetaMessage) => {
                if (cleaned) return
                const currentPath = workerTasks[idx] || msg?.path
                try {
                    if (msg?.ok && msg.music) {
                        const music = msg.music
                        const albumInfo = await albumController.updateAlbumBy({ music })
                        if (albumInfo) {
                            music.albumId = albumInfo.albumId
                        }
                        await libraryModel.updateMusic(music)
                        if (music.artist) {
                            artistUtil.insertArtist({ name: music.artist })
                        }
                    } else {
                        console.warn('[scan] failed to parse music meta:', currentPath, msg?.error)
                    }
                } catch (err) {
                    console.error('[scan] failed to persist music:', currentPath, err)
                } finally {
                    this.finishCount++
                    workerTasks[idx] = null
                    if (this.scanningQueue.length > 0 && workers[idx]) {
                        const nextPath = this.scanningQueue.pop() as string
                        workerTasks[idx] = nextPath
                        try {
                            workers[idx]?.send(nextPath)
                        } catch {
                            workerTasks[idx] = null
                            this.scanningQueue.push(nextPath)
                        }
                    }
                    tryFinish()
                }
            })

            const onWorkerDown = (reason: string) => {
                if (cleaned) return
                if (workerTasks[idx]) {
                    console.warn(`[scan] worker ${idx} exited (${reason}) during:`, workerTasks[idx])
                    workerTasks[idx] = null
                    this.finishCount++
                }
                workers[idx] = null
                tryFinish()
            }

            worker.once('error', (err) => onWorkerDown(err.message))
            worker.once('exit', (code) => onWorkerDown(`code ${code}`))
        }

        try {
            scanProcess = child_process.fork(scanDirScript)
            for (let i = 0; i < musicProcessCount; i++) {
                const worker = child_process.fork(getMusicMetaScript)
                workers.push(worker)
                bindWorker(worker, i)
            }
        } catch (err) {
            console.error('[scan] failed to spawn scan workers:', err)
            cleanup()
            return
        }

        scanProcess.on('message', async (msg: ScanDirMessage) => {
            if (cleaned) return
            if (!msg?.ok) {
                console.warn('[scan] dir scan error:', msg?.dir, msg?.error)
            }
            if (Array.isArray(msg?.dirs) && msg.dirs.length > 0) {
                const filtered = msg.dirs.filter(dir => !ignoreKeywords.some(k => dir.includes(k)))
                scanDirs = scanDirs.concat(filtered)
            }
            if (Array.isArray(msg?.musicFiles) && msg.musicFiles.length > 0) {
                for (const musicPath of msg.musicFiles) {
                    try {
                        const [existList, isDeleted] = await Promise.all([
                            skipExist ? libraryModel.getMusicBy({ path: musicPath }) : Promise.resolve([]),
                            skipDeleted ? libraryModel.getDeletedMusic({ path: musicPath }) : Promise.resolve(null),
                        ])
                        if (!existList?.length && !isDeleted) {
                            this.scanningQueue.push(musicPath)
                        }
                    } catch (err) {
                        console.warn('[scan] failed to check existing music:', musicPath, err)
                    }
                }
            }

            dispatchIdleWorkers()

            if (scanDirs.length > 0 && scanProcess) {
                try {
                    scanProcess.send(scanDirs.pop() as string)
                } catch (err) {
                    console.warn('[scan] failed to dispatch next dir:', err)
                    scanDone = true
                    killChild(scanProcess)
                    scanProcess = null
                    tryFinish()
                }
            } else {
                scanDone = true
                killChild(scanProcess)
                scanProcess = null
                tryFinish()
            }
        })

        const onScanProcessDown = (reason: string) => {
            if (cleaned || scanDone) return
            console.warn(`[scan] scanDir process stopped unexpectedly: ${reason}`)
            scanDone = true
            scanProcess = null
            tryFinish()
        }

        scanProcess.once('error', (err) => onScanProcessDown(err.message))
        scanProcess.once('exit', (code) => onScanProcessDown(`code ${code}`))

        scanProcess.send(scanDirs.pop() as string)
    }

    async scan(config: {
        skipExist?: boolean;
        skipDeleted?: boolean;
    } = {}): Promise<[scanning: string[], finishCount: number]> {
        if (!this.isScanning) {
            this.isScanning = true
            void this.scanMulticore(config)
        }
        return [this.scanningQueue.slice(0, 10), this.finishCount]
    }

    async getMusicList(pageNum = 0, limit?: number): Promise<Music[]> {
        const music = await libraryModel.getMusicList(pageNum, limit)
        return music.map(item => excludeProps(item, ['path', '_id']))
    }

    async getMusic(id: string, config?: {
        needStream: boolean;
    }) {
        const { needStream = true } = config || {}
        const music = await libraryModel.getMusic(id)
        const result: any = {}
        if (music) {
            result.music = excludeProps(music, ['_id'])
            result.size = music.size
            if (needStream) {
                const stream = createReadStream(music.path)
                const close = () => { stream.close() }
                stream.on('error', close)
                stream.on('end', close)
                result.stream = stream
            }
            return result
        }
        return null
    }

    async updateMeta(musicId: string, info: Record<string, any>) {
        const {
            title, artist, album, year, genre, trackNumber,
        } = info || {}
        const tags = filterExistProps({
            title, artist, album, year, genre, trackNumber
        })
        const music = await libraryModel.getMusic(musicId)

        let isSuccess = false
        if (music?.path) {
            const needUpdateId3 = Object.keys(tags).some(k => tags[k] !== (music as any)[k])
            isSuccess = needUpdateId3 ? await updateMusicID3(music.path, tags) : true
            if (isSuccess) {
                const musicMeta = needUpdateId3 ? await getMusicData(music.path, { extractCover: true }) : music
                const idChanged = musicMeta.id !== musicId
                if (idChanged) {
                    await Promise.all([
                        albumModel.replaceMusicId(musicId, musicMeta.id, music.albumId),
                        playlistModel.replaceMusicId(musicId, musicMeta.id),
                    ])
                }
                await albumController.updateAlbumBy({ music: musicMeta })
                return libraryModel.updateMusic(musicMeta, { prevId: musicId })
            }
        }
        return isSuccess
    }

    async searchMusic(
        keyword: string,
        conf: {
            pageNum: number;
            limit?: number;
        }) {
        const { pageNum, limit } = conf
        let musicList: Music[] = []
        try {
            musicList = await libraryModel.getMusicBy({ keyword }, pageNum, limit)
        } catch {
            musicList = []
        }
        if (musicList.length === 0) {
            try {
                musicList = await libraryModel.getMusicBy({ title: keyword }, pageNum, limit)
            } catch {
                musicList = []
            }
        }
        return musicList.map(item => excludeProps(item, ['path', '_id']))
    }

    async deleteMusic(id: string) {
        const music = await libraryModel.getMusic(id)
        const deleteNumber = await libraryModel.deleteMusic(id)
        if (deleteNumber > 0) {
            if (music) {
                await Promise.all([
                    music.albumId ? albumModel.removeMusicFromAlbum(music.albumId, id) : Promise.resolve(false),
                    playlistModel.removeMusicFromAllPlaylists(id),
                    music.path ? deleteCachedLyric(music.path).catch(() => false) : Promise.resolve(false),
                ])
            }
            return RESP_STATE.success
        }
        return RESP_STATE.alreadyDone
    }
}

const library = new Library()

export { library }
