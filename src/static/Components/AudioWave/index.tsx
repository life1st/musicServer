import * as React from 'react'
import { AudioWave as AudioWaveConstructor } from './AudioWave'

const {
  useRef,
  useEffect,
  useImperativeHandle,
  forwardRef,
} = React

interface Props {
  audioRef: React.RefObject<HTMLAudioElement>;
  className?: string;
  fillColor?: string | null;
}

interface IAudioWave {
  start: () => void;
  stop: () => void;
}

const AudioWave = forwardRef<IAudioWave, Props>((props, ref) => {
  const { audioRef, className = '', fillColor } = props
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const audioWaveRef = useRef<AudioWaveConstructor | null>(null)

  useImperativeHandle(ref, () => ({
    start: () => audioWaveRef.current?.start(),
    stop: () => audioWaveRef.current?.stop(),
  }))

  useEffect(() => {
    const canvas = canvasRef.current
    const audio = audioRef.current
    if (!canvas || !audio) return

    const instance = new AudioWaveConstructor(canvas, audio)
    if (fillColor) {
      instance.setConf({ fillColor })
    }
    audioWaveRef.current = instance

    const handleResize = () => {
      audioWaveRef.current?.resize()
    }

    let resizeObserver: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(handleResize)
      resizeObserver.observe(canvas)
    } else {
      window.addEventListener('resize', handleResize)
    }

    return () => {
      if (resizeObserver) {
        resizeObserver.disconnect()
      } else {
        window.removeEventListener('resize', handleResize)
      }
      audioWaveRef.current?.destroy()
      audioWaveRef.current = null
    }
  }, [audioRef])

  useEffect(() => {
    if (fillColor && audioWaveRef.current) {
      audioWaveRef.current.setConf({ fillColor })
    }
  }, [fillColor])

  return (
    <div className={className}>
      <canvas ref={canvasRef} style={{ height: '100%', width: '100%' }} />
    </div>
  )
})

export {
  AudioWave,
  IAudioWave,
}
