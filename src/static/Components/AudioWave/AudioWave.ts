import { colorStr2rgbaArr, genColorStrByColors } from '../../utils/color'
import { DEFAULT_CONFIG, DEFAULT_FILLCOLOR } from './consts'

interface IConfig {
  fillColor?: string;
  fps?: number;
}

const WAVE_STEP_ARR = [0, 51, 102, 153, 204, 255, 306, 357, 408]
const LEFT_STEP_ARR = [70, 141, 212, 283, 354]
const RIGHT_STEP_ARR = [90, 181, 272, 363, 454]
const SPLINE_STEPS = 16

class AudioWave {
  config: Required<IConfig> = { ...DEFAULT_CONFIG }
  canvas: HTMLCanvasElement
  audio: HTMLAudioElement
  ctx: {
    canvas: CanvasRenderingContext2D;
    audio?: AudioContext | null;
  }
  audioSource?: MediaElementAudioSourceNode
  audioAnalyser?: AnalyserNode
  private frequencyData: Uint8Array<ArrayBuffer> | null = null
  size: { width: number; height: number } = { width: 0, height: 0 }
  ratio = (typeof window !== 'undefined' && window.devicePixelRatio) || 2
  baseY = 0
  running = false
  timer: number | null = null
  prevRenderTs = 0

  constructor(canvas: HTMLCanvasElement, audio: HTMLAudioElement, config?: IConfig) {
    this.setConf(config)
    this.canvas = canvas
    this.audio = audio
    this.ctx = {
      canvas: canvas.getContext('2d') as CanvasRenderingContext2D,
    }
    this.resize()
  }

  setConf(config: IConfig = {}) {
    this.config = {
      ...DEFAULT_CONFIG,
      ...this.config,
      ...config,
    }
  }

  initBaseY() {
    this.baseY = Math.floor((this.size.height * 4) / 5)
  }

  resize() {
    const width = Math.max(0, Math.floor((this.canvas.offsetWidth || 0) * this.ratio))
    const height = Math.max(0, Math.floor((this.canvas.offsetHeight || 0) * this.ratio))
    this.size = { width, height }
    this.canvas.width = width
    this.canvas.height = height
    this.initBaseY()
    if (width > 0 && height > 0) {
      this.drawIdle()
    }
  }

  drawIdle() {
    const { width, height } = this.size
    const canvasCtx = this.ctx.canvas
    if (!canvasCtx) return
    canvasCtx.clearRect(0, 0, width, height)
    canvasCtx.beginPath()
    canvasCtx.fillStyle = this.config.fillColor || DEFAULT_FILLCOLOR
    canvasCtx.moveTo(0, this.baseY)
    canvasCtx.lineTo(width, this.baseY)
    canvasCtx.lineTo(width, height)
    canvasCtx.lineTo(0, height)
    canvasCtx.fill()
  }

  initAudio() {
    if (this.ctx.audio) return
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext
    if (!AudioCtx) return
    this.ctx.audio = new AudioCtx()
    this.audioSource = this.ctx.audio.createMediaElementSource(this.audio)
    this.audioAnalyser = this.ctx.audio.createAnalyser()
    this.audioAnalyser.connect(this.ctx.audio.destination)
    this.audioSource.connect(this.audioAnalyser)
    this.frequencyData = new Uint8Array(this.audioAnalyser.frequencyBinCount)
  }

  private drawSplineCurve(canvasCtx: CanvasRenderingContext2D, values: number[], stepWidth: number, offsetX: number) {
    for (let i = 1; i < values.length - 2; i++) {
      const p0x = (i - offsetX) * stepWidth
      const p0y = values[i - 1]
      const p1x = (i + 1 - offsetX) * stepWidth
      const p1y = values[i]
      const p2x = (i + 2 - offsetX) * stepWidth
      const p2y = values[i + 1]
      const p3x = (i + 3 - offsetX) * stepWidth
      const p3y = values[i + 2]

      for (let j = 0; j < SPLINE_STEPS; j++) {
        const t = j / SPLINE_STEPS
        const tt = t * t
        const ttt = tt * t
        const x = 0.5 * (
          2 * p1x +
          (p2x - p0x) * t +
          (2 * p0x - 5 * p1x + 4 * p2x - p3x) * tt +
          (3 * p1x - p0x - 3 * p2x + p3x) * ttt
        )
        const y = 0.5 * (
          2 * p1y +
          (p2y - p0y) * t +
          (2 * p0y - 5 * p1y + 4 * p2y - p3y) * tt +
          (3 * p1y - p0y - 3 * p2y + p3y) * ttt
        )
        canvasCtx.lineTo(x, this.baseY - y)
      }
      canvasCtx.lineTo(p2x, this.baseY - p2y)
    }
  }

  draw(array: ArrayLike<number>) {
    const fillColor = this.config.fillColor || DEFAULT_FILLCOLOR
    const { width, height } = this.size
    const canvasCtx = this.ctx.canvas
    if (!canvasCtx || width <= 0 || height <= 0) return

    canvasCtx.clearRect(0, 0, width, height)

    const waveTemp: number[] = []
    const leftTemp: number[] = []
    const rightTemp: number[] = []

    for (let i = 0; i < WAVE_STEP_ARR.length; i++) {
      waveTemp.push((array[WAVE_STEP_ARR[i]] || 0) / 2.6)
    }
    for (let i = 0; i < LEFT_STEP_ARR.length; i++) {
      leftTemp.unshift(Math.floor((array[LEFT_STEP_ARR[i]] || 0) / 4.8))
    }
    for (let i = 0; i < RIGHT_STEP_ARR.length; i++) {
      rightTemp.push(Math.floor((array[RIGHT_STEP_ARR[i]] || 0) / 4.8))
    }

    const waveArr1 = leftTemp.concat(waveTemp, rightTemp).map(d => d * 1.8)
    const waveArr2 = leftTemp.concat(rightTemp).map(d => d * 2.4)
    const waveWidth1 = Math.ceil(width / (waveArr1.length - 3))
    const waveWidth2 = Math.ceil(width / (waveArr2.length - 3))

    canvasCtx.beginPath()
    canvasCtx.fillStyle = fillColor
    canvasCtx.moveTo(-waveWidth2, this.baseY - waveArr2[0])
    this.drawSplineCurve(canvasCtx, waveArr2, waveWidth2, 1)
    canvasCtx.lineTo((waveArr2.length - 1) * waveWidth2, this.baseY - waveArr2[waveArr2.length - 1])
    canvasCtx.lineTo(width + waveWidth2, this.baseY)
    canvasCtx.lineTo(width + waveWidth2, height)
    canvasCtx.lineTo(-waveWidth2, height)
    canvasCtx.fill()

    const parsedRgba = colorStr2rgbaArr(fillColor) || colorStr2rgbaArr(DEFAULT_FILLCOLOR)
    const overlayColor = genColorStrByColors(parsedRgba, [0, 0, 0, 0.3]) || fillColor

    canvasCtx.beginPath()
    canvasCtx.fillStyle = overlayColor
    canvasCtx.moveTo(-waveWidth1 * 2, this.baseY - waveArr1[0])
    this.drawSplineCurve(canvasCtx, waveArr1, waveWidth1, 2)
    canvasCtx.lineTo(waveArr1.length * waveWidth1, this.baseY - waveArr1[waveArr1.length - 1])
    canvasCtx.lineTo(width + waveWidth1 * 2, this.baseY)
    canvasCtx.lineTo(width + waveWidth1 * 2, height)
    canvasCtx.lineTo(-2 * waveWidth1, height)
    canvasCtx.fill()
  }

  private cancelLoop() {
    if (this.timer !== null) {
      cancelAnimationFrame(this.timer)
      this.timer = null
    }
  }

  start() {
    if (!this.ctx.audio) {
      this.initAudio()
    }
    if (this.ctx.audio && this.ctx.audio.state === 'suspended') {
      this.ctx.audio.resume().catch(() => {})
    }

    this.cancelLoop()
    const { fps } = this.config
    const renderInterval = Math.floor(1000 / Math.max(1, fps))
    this.initBaseY()
    this.running = true
    this.prevRenderTs = 0

    const tick = () => {
      let shouldStop = false
      if (!this.running) {
        shouldStop = this.baseY > this.size.height
        if (!shouldStop) {
          this.baseY += 24
        } else {
          this.timer = null
          return
        }
      }

      const now = Date.now()
      if (now - this.prevRenderTs >= renderInterval) {
        this.prevRenderTs = now
        if (this.audioAnalyser && this.frequencyData) {
          this.audioAnalyser.getByteFrequencyData(this.frequencyData)
          this.draw(this.frequencyData)
        }
      }

      if (!shouldStop) {
        this.timer = requestAnimationFrame(tick)
      }
    }

    this.timer = requestAnimationFrame(tick)
  }

  stop() {
    this.running = false
  }

  destroy() {
    this.running = false
    this.cancelLoop()
    try {
      this.audioSource?.disconnect()
      this.audioAnalyser?.disconnect()
    } catch {
      // ignore disconnect errors
    }
    if (this.ctx.audio && this.ctx.audio.state !== 'closed') {
      this.ctx.audio.close().catch(() => {})
    }
    this.ctx.audio = null
    this.frequencyData = null
  }
}

export { AudioWave }
