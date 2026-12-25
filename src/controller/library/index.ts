import { createReadStream, type ReadStream } from 'fs'
import { updateMusicID3 } from '../../utils/file'
import { getMusicData } from '../../utils/music'
import { libraryModel } from '../../model/libraryModel'
import { albumModel } from '../../model/albumModel'
import { playlistModel } from '../../model/playlistModel'
import { trackSemanticsModel } from '../../model/trackSemanticsModel'
import { album as albumController } from '../album'
import type { Music } from '../../types/Music'
import { RESP_STATE } from '../../shareCommon/consts'
import { excludeProps, filterExistProps } from '../../utils/obj'
import { artistUtil } from '../../utils/artists'
import { deleteCachedLyric } from '../../utils/lyrics'
import type { PrunePreview } from '../../types/libraryTask'
import { ScanRunner } from './scanRunner'
import type { ScanConfig, ScanSnapshot, ScanSseEvent, ScanStatus } from './types'

export type {
    ComputePruneCandidatesOptions,
    ComputePruneCandidatesResult,
    PruneCandidate,
    PruneMetaEntry,
    PruneReason,
    ScanConfig,
    ScanLogEntry,
    ScanLogLevel,
    ScanPhase,
    ScanSnapshot,
    ScanSseEvent,
    ScanStatus,
} from './types'
export { computePruneCandidates } from './prune'

class Library {
    private runner = new ScanRunner()
    private metaUpdateLocks = new Map<string, Promise<unknown>>()

    get isScanning(): boolean {
        return this.runner.isScanning
    }

    set isScanning(value: boolean) {
        this.runner.isScanning = value
    }

    get scanningQueue(): string[] {
        return this.runner.scanningQueue
    }

    set scanningQueue(value: string[]) {
        this.runner.scanningQueue = value
    }

    get finishCount(): number {
        return this.runner.finishCount
    }

    set finishCount(value: number) {
        this.runner.finishCount = value
    }

    getScanSnapshot(afterId = 0, clientScanId?: string): ScanSnapshot {
        return this.runner.getScanSnapshot(afterId, clientScanId)
    }

    subscribeScanEvents(subscriber: { onEvent: (ev: ScanSseEvent) => void; onClose: () => void }): () => void {
        return this.runner.subscribeScanEvents(subscriber)
    }

    closeSseClients(): void {
        this.runner.closeSseClients()
    }

    getScanStatus(): ScanStatus {
        return this.runner.getScanStatus()
    }

    stopScan(): void {
        this.runner.stopScan()
    }

    previewPrune(config?: { musicDir?: string; dirConcurrency?: number }): Promise<PrunePreview> {
        return this.runner.previewPrune(config)
    }

    runScan(config: ScanConfig = {}): Promise<ScanStatus> {
        return this.runner.runScan(config)
    }

    scan(config: ScanConfig = {}): Promise<[scanning: string[], finishCount: number]> {
        return this.runner.scan(config)
    }

    async getMusicList(pageNum = 0, limit?: number): Promise<Music[]> {
        const music = await libraryModel.getMusicList(pageNum, limit)
        return music.map(item => excludeProps(item, ['path', '_id']))
    }

    async getMusic(id: string, config?: {
        needStream: boolean;
    }): Promise<{ music: Music; size: number | string; stream?: ReadStream } | null> {
        const { needStream = true } = config || {}
        const music = await libraryModel.getMusic(id)
        if (!music) return null

        const result: { music: Music; size: number | string; stream?: ReadStream } = {
            music: excludeProps(music, ['_id']),
            size: music.size,
        }
        if (needStream) {
            const stream = createReadStream(music.path)
            const close = () => { stream.close() }
            stream.on('error', close)
            stream.on('end', close)
            result.stream = stream
        }
        return result
    }

    private withMetaUpdateLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
        const prev = this.metaUpdateLocks.get(key) ?? Promise.resolve()
        const next = prev.then(fn, fn)
        const cleanup = () => {
            if (this.metaUpdateLocks.get(key) === tracked) {
                this.metaUpdateLocks.delete(key)
            }
        }
        const tracked = next.then(cleanup, cleanup)
        this.metaUpdateLocks.set(key, tracked)
        return next
    }

    async updateMeta(musicId: string, info: Record<string, any>) {
        return this.withMetaUpdateLock(`id:${musicId}`, async () => {
            const {
                title, artist, album, year, genre, trackNumber,
            } = info || {}
            const tags = filterExistProps({
                title, artist, album, year, genre, trackNumber,
            })
            const music = await libraryModel.getMusic(musicId)
            if (!music?.path) {
                return false
            }
            return this.withMetaUpdateLock(`path:${music.path}`, async () => {
                const latest = await libraryModel.getMusic(musicId)
                if (!latest?.path) {
                    return false
                }
                const latestRecord = latest as unknown as Record<string, unknown>
                const needUpdateId3 = Object.keys(tags).some(k => tags[k] !== latestRecord[k])
                const isSuccess = needUpdateId3 ? await updateMusicID3(latest.path, tags) : true
                if (isSuccess) {
                    const musicMeta = needUpdateId3 ? await getMusicData(latest.path, { extractCover: true }) : latest
                    const idChanged = musicMeta.id !== musicId
                    if (idChanged) {
                        await Promise.all([
                            albumModel.replaceMusicId(musicId, musicMeta.id, latest.albumId),
                            playlistModel.replaceMusicId(musicId, musicMeta.id),
                            trackSemanticsModel.replaceMusicId(musicId, musicMeta.id),
                        ])
                    }
                    await albumController.updateAlbumBy({ music: musicMeta })
                    const updatedResult = await libraryModel.updateMusic(musicMeta, { prevId: musicId })
                    await artistUtil.rebuildFromLibrary().catch(() => {})
                    return updatedResult
                }
                return isSuccess
            })
        })
    }

    async searchMusic(
        keyword: string,
        conf: {
            pageNum: number;
            limit?: number;
        },
    ) {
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
                await artistUtil.rebuildFromLibrary().catch(() => {})
            }
            return RESP_STATE.success
        }
        return RESP_STATE.alreadyDone
    }
}

const library = new Library()

export { library }
