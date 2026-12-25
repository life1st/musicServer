import fs from 'fs'
import os from 'os'
import path from 'path'

process.env.NODE_ENV = 'test'

if (!process.env.MUSIC_SERVER_CONFIG_DIR || !process.env.MUSIC_SERVER_MUSIC_DIR) {
    const workerTmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'musicserver-vitest-worker-'))
    if (!process.env.MUSIC_SERVER_CONFIG_DIR) {
        process.env.MUSIC_SERVER_CONFIG_DIR = path.join(workerTmpRoot, 'config')
    }
    if (!process.env.MUSIC_SERVER_MUSIC_DIR) {
        process.env.MUSIC_SERVER_MUSIC_DIR = path.join(workerTmpRoot, 'music')
        fs.mkdirSync(process.env.MUSIC_SERVER_MUSIC_DIR, { recursive: true })
    }
    process.once('exit', () => {
        try {
            fs.rmSync(workerTmpRoot, { recursive: true, force: true })
        } catch {
            // ignore cleanup errors on exit
        }
    })
}
