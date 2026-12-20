import { getMusicData } from '../utils/music'
import { Music } from '../types/Music'

export interface GetMusicMetaResult {
    ok: boolean;
    path: string;
    music?: Music;
    error?: string;
}

process.on('message', async (musicPath: string) => {
    if (!musicPath || typeof musicPath !== 'string') {
        const res: GetMusicMetaResult = {
            ok: false,
            path: String(musicPath || ''),
            error: 'invalid music path',
        }
        process.send?.(res)
        return
    }

    try {
        const music = await getMusicData(musicPath, { extractCover: true })
        const res: GetMusicMetaResult = {
            ok: true,
            path: musicPath,
            music,
        }
        process.send?.(res)
    } catch (err: any) {
        const res: GetMusicMetaResult = {
            ok: false,
            path: musicPath,
            error: err?.message || String(err),
        }
        process.send?.(res)
    }
})
