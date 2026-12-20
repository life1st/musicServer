import fs from 'fs/promises'
import path from 'path'
import { isMusicFile } from '../utils/file'

export interface ScanDirResult {
    ok: boolean;
    dir: string;
    dirs: string[];
    musicFiles: string[];
    error?: string;
}

process.on('message', async (dir: string) => {
    const tmpDirs: string[] = []
    const musicFiles: string[] = []

    if (!dir || typeof dir !== 'string') {
        const res: ScanDirResult = {
            ok: false,
            dir: String(dir || ''),
            dirs: tmpDirs,
            musicFiles,
            error: 'invalid dir path',
        }
        process.send?.(res)
        return
    }

    try {
        const files = await fs.readdir(dir)
        for (const file of files) {
            const fullPath = path.join(dir, file)
            try {
                const stat = await fs.stat(fullPath)
                if (stat.isDirectory()) {
                    tmpDirs.push(fullPath)
                } else if (stat.isFile() && isMusicFile(fullPath)) {
                    musicFiles.push(fullPath)
                }
            } catch (err: any) {
                console.warn('[scanDir] skip entry:', fullPath, err?.message || err)
            }
        }
        const res: ScanDirResult = {
            ok: true,
            dir,
            dirs: tmpDirs,
            musicFiles,
        }
        process.send?.(res)
    } catch (err: any) {
        const res: ScanDirResult = {
            ok: false,
            dir,
            dirs: tmpDirs,
            musicFiles,
            error: err?.message || String(err),
        }
        process.send?.(res)
    }
})
