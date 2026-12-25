import { describe, it, expect } from 'vitest'
import { getImgThemeColors } from '../../src/static/utils/color'
import { AudioWave } from '../../src/static/Components/AudioWave/AudioWave'

describe('frontend utilities', () => {
    it('getImgThemeColors uses correct height, single getImageData, descending sort, and no DOM append', () => {
        const g = globalThis as Record<string, unknown>
        const origDoc = g.document
        let appendedCount = 0
        let getImageDataCalls = 0
        const createdCanvas = {
            width: 0,
            height: 0,
            getContext: () => ({
                clearRect: () => {},
                drawImage: () => {},
                getImageData: (_x: number, _y: number, w: number, h: number) => {
                    getImageDataCalls++
                    const data = new Uint8ClampedArray(w * h * 4)
                    // Fill mostly red (200, 30, 30) and a few blue pixels (30, 30, 200)
                    for (let i = 0; i < w * h; i++) {
                        const isBlue = i < 5
                        data[i * 4] = isBlue ? 30 : 200
                        data[i * 4 + 1] = 30
                        data[i * 4 + 2] = isBlue ? 200 : 30
                        data[i * 4 + 3] = 255
                    }
                    return { data }
                },
            }),
        }

        g.document = {
            createElement: () => createdCanvas,
            body: { appendChild: () => { appendedCount++ } },
        }
        try {
            const colors = getImgThemeColors({
                naturalWidth: 600,
                naturalHeight: 600,
                width: 600,
                height: 600,
            } as HTMLImageElement)
            expect(createdCanvas.width).toBe(24)
            expect(createdCanvas.height).toBe(24)
            expect(getImageDataCalls).toBe(1)
            expect(appendedCount).toBe(0)
            expect(colors.length).toBeGreaterThanOrEqual(2)
            expect(colors[0][0]).toBe(200)
            expect(colors[0][2]).toBe(30)
        } finally {
            g.document = origDoc
        }
    })

    it('AudioWave keeps single active RAF on repeated start() and cleans up on destroy()', () => {
        const g = globalThis as Record<string, unknown>
        const origRaf = g.requestAnimationFrame
        const origCaf = g.cancelAnimationFrame
        const origWin = g.window
        const activeIds = new Set<number>()
        let nextId = 1
        let closed = false

        g.requestAnimationFrame = () => {
            const id = nextId++
            activeIds.add(id)
            return id
        }
        g.cancelAnimationFrame = (id: number) => {
            activeIds.delete(id)
        }
        g.window = {
            devicePixelRatio: 1,
            AudioContext: class {
                state = 'running'
                destination = {}
                createMediaElementSource() { return { connect: () => {}, disconnect: () => {} } }
                createAnalyser() {
                    return {
                        frequencyBinCount: 512,
                        connect: () => {},
                        disconnect: () => {},
                        getByteFrequencyData: () => {},
                    }
                }
                resume() { return Promise.resolve() }
                close() { closed = true; this.state = 'closed'; return Promise.resolve() }
            },
        }

        try {
            const mockCtx = {
                clearRect: () => {},
                beginPath: () => {},
                moveTo: () => {},
                lineTo: () => {},
                fill: () => {},
                fillStyle: '',
            }
            const mockCanvas = {
                offsetWidth: 400,
                offsetHeight: 300,
                width: 0,
                height: 0,
                getContext: () => mockCtx,
            } as unknown as HTMLCanvasElement
            const wave = new AudioWave(mockCanvas, {} as HTMLAudioElement)
            for (let i = 0; i < 5; i++) {
                wave.start()
            }
            expect(activeIds.size).toBe(1)
            wave.destroy()
            expect(activeIds.size).toBe(0)
            expect(closed).toBe(true)
        } finally {
            g.requestAnimationFrame = origRaf
            g.cancelAnimationFrame = origCaf
            g.window = origWin
        }
    })
})
