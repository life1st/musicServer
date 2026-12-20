import * as React from 'react'
import { createRoot } from 'react-dom/client'

export interface ModalControl<T> {
  resolve: (value: T) => void;
  reject: (reason?: any) => void;
  dispose: () => void;
}

export function mountModal<T = any>(
  render: (control: ModalControl<T>) => React.ReactNode,
  unmountDelay = 0,
): Promise<T> {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let disposed = false
  let settled = false

  const removeContainer = () => {
    try {
      root.unmount()
    } catch {
      // ignore double unmount
    }
    if (container.parentNode) {
      container.parentNode.removeChild(container)
    }
  }

  const dispose = () => {
    if (disposed) return
    disposed = true
    if (unmountDelay > 0) {
      window.setTimeout(removeContainer, unmountDelay)
    } else {
      removeContainer()
    }
  }

  return new Promise<T>((resolvePromise, rejectPromise) => {
    const control: ModalControl<T> = {
      resolve: (value: T) => {
        if (!settled) {
          settled = true
          resolvePromise(value)
        }
      },
      reject: (reason?: any) => {
        if (!settled) {
          settled = true
          rejectPromise(reason)
        }
      },
      dispose,
    }
    root.render(render(control))
  })
}
