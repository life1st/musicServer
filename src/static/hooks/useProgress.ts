import { useEffect, useRef } from 'react'
import { useMemoizedFn } from 'ahooks'

interface Params {
    containerRef: React.RefObject<HTMLDivElement>;
    onProgressSet: (progress: number) => void;
    onMove?: (progress: number) => void;
    onPressStatusChange?: (isPressing: boolean) => void;
}

const calcPercent = (el: HTMLElement, clientX: number): number => {
    const rect = el.getBoundingClientRect()
    if (!rect.width || rect.width <= 0) {
        return 0
    }
    const raw = ((clientX - rect.left) / rect.width) * 100
    const clamped = Math.max(0, Math.min(100, raw))
    return Number(clamped.toFixed(2))
}

export const useProgress = (params: Params) => {
    const { containerRef, onProgressSet, onMove, onPressStatusChange } = params
    const isDraggingRef = useRef(false)
    const activePointerIdRef = useRef<number | null>(null)

    const emitSet = useMemoizedFn((percent: number) => onProgressSet(percent))
    const emitMove = useMemoizedFn((percent: number) => onMove?.(percent))
    const emitPress = useMemoizedFn((pressing: boolean) => onPressStatusChange?.(pressing))

    useEffect(() => {
        const el = containerRef.current
        if (!el) {
            return
        }

        const handlePointerMove = (e: PointerEvent) => {
            if (!isDraggingRef.current) return
            if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
                return
            }
            emitMove(calcPercent(el, e.clientX))
        }

        const finishDrag = (e: PointerEvent) => {
            if (!isDraggingRef.current) return
            if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
                return
            }
            isDraggingRef.current = false
            activePointerIdRef.current = null
            window.removeEventListener('pointermove', handlePointerMove)
            window.removeEventListener('pointerup', finishDrag)
            window.removeEventListener('pointercancel', finishDrag)
            emitPress(false)
            emitSet(calcPercent(el, e.clientX))
        }

        const handlePointerDown = (e: PointerEvent) => {
            if (e.button !== 0 && e.pointerType === 'mouse') return
            isDraggingRef.current = true
            activePointerIdRef.current = e.pointerId
            emitPress(true)
            emitMove(calcPercent(el, e.clientX))
            window.addEventListener('pointermove', handlePointerMove)
            window.addEventListener('pointerup', finishDrag)
            window.addEventListener('pointercancel', finishDrag)
        }

        el.addEventListener('pointerdown', handlePointerDown)
        return () => {
            el.removeEventListener('pointerdown', handlePointerDown)
            window.removeEventListener('pointermove', handlePointerMove)
            window.removeEventListener('pointerup', finishDrag)
            window.removeEventListener('pointercancel', finishDrag)
            if (isDraggingRef.current) {
                isDraggingRef.current = false
                activePointerIdRef.current = null
                emitPress(false)
            }
        }
    }, [containerRef, emitMove, emitPress, emitSet])
}
