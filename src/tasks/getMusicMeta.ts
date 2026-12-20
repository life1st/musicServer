import { parentPort } from 'worker_threads'
import { getMusicData } from '../utils/music'
import { Music } from '../types/Music'

export interface GetMusicMetaTask {
    taskId: number;
    musicPath: string;
    extractCover?: boolean;
    fallbackCoverPath?: string;
    musicDir?: string;
}

export interface GetMusicMetaResult {
    taskId: number;
    ok: boolean;
    path: string;
    music?: Music;
    error?: string;
}

if (parentPort) {
    parentPort.on('message', async (task: GetMusicMetaTask) => {
        const taskId = typeof task?.taskId === 'number' ? task.taskId : -1
        const musicPath = task?.musicPath
        if (!musicPath || typeof musicPath !== 'string') {
            const res: GetMusicMetaResult = {
                taskId,
                ok: false,
                path: String(musicPath || ''),
                error: 'invalid music path',
            }
            parentPort?.postMessage(res)
            return
        }

        try {
            const music = await getMusicData(musicPath, {
                extractCover: Boolean(task.extractCover),
                fallbackCoverPath: task.fallbackCoverPath,
                musicDir: task.musicDir,
            })
            const res: GetMusicMetaResult = {
                taskId,
                ok: true,
                path: musicPath,
                music,
            }
            parentPort?.postMessage(res)
        } catch (err: any) {
            const res: GetMusicMetaResult = {
                taskId,
                ok: false,
                path: musicPath,
                error: err?.message || String(err),
            }
            parentPort?.postMessage(res)
        }
    })
}
