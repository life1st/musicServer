import { describe, it, expect, vi, afterEach } from 'vitest'
import { formatSseFrame, parseAfterId, type SseFrame } from '../../src/utils/sse'
import { SseEventHub } from '../../src/utils/sseHub'

interface TestLog {
    id: number
    msg: string
}

interface TestStatus {
    phase: string
    done: number
}

describe('sse & sseHub utils', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    describe('formatSseFrame', () => {
        it('formats event and JSON data without id when id is omitted or non-positive', () => {
            expect(formatSseFrame({ event: 'status', data: { ok: true } }))
                .toBe('event: status\ndata: {"ok":true}\n\n')
            expect(formatSseFrame({ event: 'log', id: 0, data: 'hello' }))
                .toBe('event: log\ndata: "hello"\n\n')
        })

        it('includes id line when id is positive', () => {
            expect(formatSseFrame({ event: 'log', id: 42, data: { msg: 'hi' } }))
                .toBe('id: 42\nevent: log\ndata: {"msg":"hi"}\n\n')
        })
    })

    describe('parseAfterId', () => {
        it('prefers header over query parameter', () => {
            expect(parseAfterId('15', '3')).toBe(15)
            expect(parseAfterId('  27 ', '9')).toBe(27)
        })

        it('falls back to query when header is empty or whitespace', () => {
            expect(parseAfterId('', '12')).toBe(12)
            expect(parseAfterId('   ', '8')).toBe(8)
            expect(parseAfterId(undefined, '5')).toBe(5)
        })

        it('returns 0 for missing, zero, negative, or non-numeric values', () => {
            expect(parseAfterId(undefined, undefined)).toBe(0)
            expect(parseAfterId('0', '0')).toBe(0)
            expect(parseAfterId('-4', undefined)).toBe(0)
            expect(parseAfterId('abc', undefined)).toBe(0)
            expect(parseAfterId(123, 'not-num')).toBe(0)
        })
    })

    describe('SseEventHub', () => {
        const makeHub = (opts?: { maxLogBuffer?: number; intervalMs?: number }) =>
            new SseEventHub<TestStatus, TestLog>({
                maxLogBuffer: opts?.maxLogBuffer ?? 3,
                statusBroadcastIntervalMs: opts?.intervalMs ?? 250,
                events: { status: 'status', log: 'log', done: 'done' },
            })

        it('assigns monotonic log IDs and caps the ring buffer', () => {
            const hub = makeHub({ maxLogBuffer: 3 })
            const l1 = hub.emitLog({ msg: 'a' })
            const l2 = hub.emitLog({ msg: 'b' })
            const l3 = hub.emitLog({ msg: 'c' })
            const l4 = hub.emitLog({ msg: 'd' })

            expect([l1.id, l2.id, l3.id, l4.id]).toEqual([1, 2, 3, 4])
            expect(hub.latestLogId).toBe(4)

            const snap = hub.getSnapshot(0)
            expect(snap.reset).toBe(true)
            expect(snap.truncated).toBe(false)
            expect(snap.logs.map(l => l.id)).toEqual([2, 3, 4])
        })

        it('supports getSnapshot reset, incremental replay, and truncated detection', () => {
            const hub = makeHub({ maxLogBuffer: 3 })
            for (let i = 1; i <= 5; i++) {
                hub.emitLog({ msg: `m${i}` })
            }

            const replayWithoutGap = hub.getSnapshot(3, 's1', 's1')
            expect(replayWithoutGap).toEqual({
                logs: [{ id: 4, msg: 'm4' }, { id: 5, msg: 'm5' }],
                reset: false,
                truncated: false,
                latestLogId: 5,
            })

            const exactOldestBoundaryReplay = hub.getSnapshot(2, 's1', 's1')
            expect(exactOldestBoundaryReplay.reset).toBe(false)
            expect(exactOldestBoundaryReplay.truncated).toBe(false)
            expect(exactOldestBoundaryReplay.logs.map(l => l.id)).toEqual([3, 4, 5])

            const evictedGapReplay = hub.getSnapshot(1, 's1', 's1')
            expect(evictedGapReplay.reset).toBe(false)
            expect(evictedGapReplay.truncated).toBe(true)
            expect(evictedGapReplay.logs.map(l => l.id)).toEqual([3, 4, 5])

            const futureAfterIdSnapshot = hub.getSnapshot(99, 's1', 's1')
            expect(futureAfterIdSnapshot.reset).toBe(true)
            expect(futureAfterIdSnapshot.truncated).toBe(false)

            const changedSessionSnapshot = hub.getSnapshot(4, 'old-session', 'new-session')
            expect(changedSessionSnapshot.reset).toBe(true)
            expect(changedSessionSnapshot.logs.map(l => l.id)).toEqual([3, 4, 5])
        })

        it('throttles non-forced emitStatus and allows forced emits', () => {
            vi.useFakeTimers()
            vi.setSystemTime(1000)

            const hub = makeHub({ intervalMs: 250 })
            const received: SseFrame[] = []
            hub.subscribe({
                onEvent: ev => received.push(ev),
                onClose: () => {},
            })

            hub.emitStatus({ phase: 'run', done: 1 })
            hub.emitStatus({ phase: 'run', done: 2 })
            hub.emitStatus({ phase: 'run', done: 3 }, true)

            expect(received).toHaveLength(2)
            expect(received[0].data).toEqual({ phase: 'run', done: 1 })
            expect(received[1].data).toEqual({ phase: 'run', done: 3 })

            vi.advanceTimersByTime(250)
            hub.emitStatus({ phase: 'run', done: 4 })
            expect(received).toHaveLength(3)
            expect(received[2].data).toEqual({ phase: 'run', done: 4 })
        })

        it('delivers log/done events, supports wrappers, unsubscribe, and closeAll', () => {
            const hub = new SseEventHub<TestStatus, TestLog>({
                events: { status: 's', log: 'l', done: 'd' },
                wrapStatus: s => ({ wrappedStatus: s }),
                wrapLog: l => ({ wrappedLog: l }),
                wrapDone: s => ({ wrappedDone: s }),
            })

            const eventsA: SseFrame[] = []
            const onCloseA = vi.fn()
            const eventsB: SseFrame[] = []
            const onCloseB = vi.fn()

            const unsubA = hub.subscribe({ onEvent: e => eventsA.push(e), onClose: onCloseA })
            hub.subscribe({ onEvent: e => eventsB.push(e), onClose: onCloseB })

            hub.emitStatus({ phase: 'p', done: 1 }, true)
            unsubA()
            hub.emitLog({ msg: 'onlyB' })
            hub.emitDone({ phase: 'done', done: 1 })

            expect(eventsA).toEqual([{ event: 's', data: { wrappedStatus: { phase: 'p', done: 1 } } }])
            expect(eventsB).toEqual([
                { event: 's', data: { wrappedStatus: { phase: 'p', done: 1 } } },
                { event: 'l', id: 1, data: { wrappedLog: { id: 1, msg: 'onlyB' } } },
                { event: 'd', data: { wrappedDone: { phase: 'done', done: 1 } } },
            ])

            hub.closeAll()
            expect(onCloseA).not.toHaveBeenCalled()
            expect(onCloseB).toHaveBeenCalledTimes(1)

            hub.emitLog({ msg: 'after-close' })
            expect(eventsB).toHaveLength(3)

            hub.clearLogs()
            expect(hub.getSnapshot(0).logs).toEqual([])
        })
    })
})
