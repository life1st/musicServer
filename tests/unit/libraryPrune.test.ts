import { describe, it, expect } from 'vitest'
import { computePruneCandidates } from '../../src/controller/library'

describe('computePruneCandidates', () => {
    it('classifies ignored/corrupt/missing and handles skippedReason', () => {
        const root = '/tmp/music-lib'
        const existingMap = new Map([
            [`${root}/keep.mp3`, { id: 'k1', albumId: 'a1' }],
            [`${root}/._hidden.mp3`, { id: 'h1', albumId: 'a1' }],
            [`${root}/@eaDir/meta.mp3`, { id: '', albumId: 'a1' }], // ignored takes precedence over corrupt
            [`${root}/ghost.mp3`, { id: '   ', albumId: 'a2' }],
            [`${root}/ghost-on-disk.mp3`, { id: '', albumId: 'a2' }], // discovered -> not corrupt
            [`${root}/missing1.mp3`, { id: 'm1', albumId: 'a3' }],
            [`${root}/missing2.mp3`, { id: 'm2', albumId: 'a3' }],
        ])
        const discovered = new Set([`${root}/keep.mp3`, `${root}/ghost-on-disk.mp3`])

        // 1. Normal pruneMissing=true
        const normal = computePruneCandidates(existingMap, discovered, {
            musicDir: root,
            rootReadable: true,
            dirErrorsCount: 0,
            pruneMissing: true,
        })
        expect(normal.skippedReason).toBeUndefined()
        expect(normal.counts).toEqual({ ignored: 2, corrupt: 1, missing: 2 })
        expect(normal.toRemove.size).toBe(5)
        expect(normal.toRemove.get(`${root}/._hidden.mp3`)?.reason).toBe('ignored')
        expect(normal.toRemove.get(`${root}/@eaDir/meta.mp3`)?.reason).toBe('ignored')
        expect(normal.toRemove.get(`${root}/ghost.mp3`)?.reason).toBe('corrupt')
        expect(normal.toRemove.get(`${root}/missing1.mp3`)?.reason).toBe('missing')
        expect(normal.toRemove.get(`${root}/missing2.mp3`)?.reason).toBe('missing')

        // 2. dirErrorsCount > 0 skips missing and sets skippedReason
        const withDirErr = computePruneCandidates(existingMap, discovered, {
            musicDir: root,
            rootReadable: true,
            dirErrorsCount: 3,
            pruneMissing: true,
        })
        expect(withDirErr.skippedReason).toBe('有 3 个目录读取失败，为避免误删已跳过清理失效曲目')
        expect(withDirErr.counts).toEqual({ ignored: 2, corrupt: 1, missing: 0 })
        expect(withDirErr.toRemove.has(`${root}/missing1.mp3`)).toBe(false)

        // 3. !rootReadable skips corrupt and missing and sets skippedReason
        const unreadable = computePruneCandidates(existingMap, discovered, {
            musicDir: root,
            rootReadable: false,
            dirErrorsCount: 1,
            pruneMissing: true,
        })
        expect(unreadable.skippedReason).toBe('音乐目录不可读，已跳过清理')
        expect(unreadable.counts).toEqual({ ignored: 2, corrupt: 0, missing: 0 })
        expect(unreadable.toRemove.has(`${root}/ghost.mp3`)).toBe(false)
        expect(unreadable.toRemove.has(`${root}/missing1.mp3`)).toBe(false)

        // 4. pruneMissing=false does not populate skippedReason or missing
        const noPrune = computePruneCandidates(existingMap, discovered, {
            musicDir: root,
            rootReadable: false,
            dirErrorsCount: 2,
            pruneMissing: false,
        })
        expect(noPrune.skippedReason).toBeUndefined()
        expect(noPrune.counts).toEqual({ ignored: 2, corrupt: 0, missing: 0 })
    })
})
