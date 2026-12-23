import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

export const prefersReducedMotion = (): boolean =>
  typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** Calls `onFrame` on every animation frame, or four times a second when reduced motion is requested. */
export function useFrameLoop(onFrame: () => void): void {
  const latest = useRef(onFrame)
  useEffect(() => {
    latest.current = onFrame
  })
  useEffect(() => {
    if (prefersReducedMotion()) {
      const timer = setInterval(() => latest.current(), 250)
      return () => clearInterval(timer)
    }
    let handle = 0
    const loop = () => {
      latest.current()
      handle = requestAnimationFrame(loop)
    }
    handle = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(handle)
  }, [])
}

export type Draw = (ctx: CanvasRenderingContext2D, width: number, height: number) => void

/** Redraws a canvas continuously at its CSS size and the display's pixel density. */
export function useCanvas(draw: Draw): RefObject<HTMLCanvasElement | null> {
  const ref = useRef<HTMLCanvasElement>(null)
  useFrameLoop(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const { clientWidth: width, clientHeight: height } = canvas
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)
    if (width > 0 && height > 0) draw(ctx, width, height)
  })
  return ref
}
