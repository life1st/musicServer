import { useEffect } from 'react'
import { useMemoizedFn } from 'ahooks'

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) {
    return false
  }
  const tagName = target.tagName
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') {
    return true
  }
  return Boolean(target.isContentEditable)
}

export const useShortcuts = (shortcuts: {
  [key: string]: {
    ctrl?: boolean;
    handler: (config: { ctrl: boolean }) => void;
  };
}) => {
  const keydownHandler = useMemoizedFn((e: KeyboardEvent) => {
    const { ctrlKey, metaKey, code } = e
    const shortcut = shortcuts[code.toLowerCase()]
    if (!shortcut) {
      return
    }
    const hasModifier = ctrlKey || metaKey
    if (!shortcut.ctrl && isEditableTarget(e.target)) {
      return
    }
    if (!shortcut.ctrl || hasModifier) {
      e.preventDefault()
      shortcut.handler?.({ ctrl: hasModifier })
    }
  })

  useEffect(() => {
    document.body.addEventListener('keydown', keydownHandler)
    return () => {
      document.body.removeEventListener('keydown', keydownHandler)
    }
  }, [keydownHandler])
}
