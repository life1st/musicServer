import { describe, it, expect, vi, afterEach } from 'vitest'
import type { LibraryTask } from '../../src/static/API'
import { formatDurationZh } from '../../src/static/API/analyticsApi'
import {
    formatDuration,
    formatFinishedTime,
    formatLogTime,
    formatTrimmedPath,
    getTaskMetrics,
    pad2,
} from '../../src/static/Components/SettingModal/formatters'

describe('SettingModal formatters & formatDurationZh', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    it('pad2 zero-pads single digit numbers', () => {
        expect(pad2(0)).toBe('00')
        expect(pad2(7)).toBe('07')
        expect(pad2(12)).toBe('12')
    })

    it('formatLogTime formats timestamp as HH:mm:ss', () => {
        const ts = new Date(2025, 0, 15, 9, 5, 3).getTime()
        expect(formatLogTime(ts)).toBe('09:05:03')
    })

    it('formatFinishedTime formats relative, same-day, and older timestamps', () => {
        vi.useFakeTimers()
        const now = new Date(2026, 4, 20, 15, 30, 0).getTime()
        vi.setSystemTime(now)

        expect(formatFinishedTime(now - 30_000)).toBe('刚刚')
        expect(formatFinishedTime(now + 5_000)).toBe('刚刚')
        expect(formatFinishedTime(now - 5 * 60_000)).toBe('5 分钟前')

        const earlierSameDay = new Date(2026, 4, 20, 8, 5, 0).getTime()
        expect(formatFinishedTime(earlierSameDay)).toBe('08:05')

        const previousDay = new Date(2026, 4, 18, 22, 9, 0).getTime()
        expect(formatFinishedTime(previousDay)).toBe('05-18 22:09')
    })

    it('formatDuration formats ms, seconds, and minutes/seconds', () => {
        expect(formatDuration(-100)).toBe('0ms')
        expect(formatDuration(450)).toBe('450ms')
        expect(formatDuration(1250)).toBe('1.3s')
        expect(formatDuration(65_000)).toBe('1m 5s')
    })

    it('formatTrimmedPath shortens long absolute paths and preserves short/relative paths', () => {
        expect(formatTrimmedPath('')).toBe('')
        expect(formatTrimmedPath('relative/dir/file.mp3')).toBe('relative/dir/file.mp3')
        expect(formatTrimmedPath('/a/b/c.mp3')).toBe('/a/b/c.mp3')
        expect(formatTrimmedPath('/var/data/music/Jay/Album/01.mp3')).toBe('…/Jay/Album/01.mp3')
        expect(formatTrimmedPath('C:\\Users\\Me\\Music\\Jay\\01.mp3')).toBe('…/Music/Jay/01.mp3')
    })

    it('getTaskMetrics maps rebuild_albums, rebuild_artists, and scan tasks', () => {
        const albumTask: LibraryTask = {
            taskId: '1',
            kind: 'rebuild_albums',
            trigger: 'user',
            state: 'done',
            phase: 'done',
            progress: { done: 12, total: 12 },
            summary: { count: 12, deletedAlbums: 2, failed: 1 },
            startedAt: 1,
        }
        expect(getTaskMetrics(albumTask)).toEqual([
            { label: '曲目数', value: 12 },
            { label: '清理空专辑', value: 2 },
            { label: '失败', value: 1, tone: 'danger' },
        ])

        const artistTask: LibraryTask = {
            taskId: '2',
            kind: 'rebuild_artists',
            trigger: 'user',
            state: 'done',
            phase: 'done',
            progress: { done: 8, total: 8 },
            summary: { total: 8, pruned: 1, queuedCovers: 3 },
            startedAt: 1,
        }
        expect(getTaskMetrics(artistTask)).toEqual([
            { label: '歌手数', value: 8 },
            { label: '清理', value: 1 },
            { label: '头像入队', value: 3 },
        ])

        const scanTask: LibraryTask = {
            taskId: '3',
            kind: 'sync',
            trigger: 'user',
            state: 'done',
            phase: 'done',
            progress: { done: 20, total: 20 },
            summary: { added: 5, updated: 3, skipped: 10, pruned: 2, failed: 0 },
            startedAt: 1,
        }
        expect(getTaskMetrics(scanTask)).toEqual([
            { label: '新增', value: 5 },
            { label: '更新', value: 3 },
            { label: '跳过', value: 10 },
            { label: '清理', value: 2 },
            { label: '失败', value: 0 },
        ])
    })

    it('formatDurationZh formats negative, 0ms, seconds, minutes, and hours', () => {
        expect(formatDurationZh(-60_000)).toBe('0 分钟')
        expect(formatDurationZh(0)).toBe('0 分钟')
        expect(formatDurationZh(45_000)).toBe('0 分钟')
        expect(formatDurationZh(5 * 60_000)).toBe('5 分钟')
        expect(formatDurationZh(60 * 60_000)).toBe('1 小时')
        expect(formatDurationZh(125 * 60_000)).toBe('2 小时 5 分')
    })
})
