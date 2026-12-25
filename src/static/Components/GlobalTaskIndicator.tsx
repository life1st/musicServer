import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import {
  currentTaskAtom,
  settingModalFocusLogsAtom,
  settingModalOpenAtom,
} from '../model/settings'
import {
  formatTaskProgress,
  TASK_KIND_LABEL,
  TASK_PHASE_LABEL,
  TASK_TRIGGER_LABEL,
} from '../hooks/useLibraryTaskStream'

export const GlobalTaskIndicator: React.FC = () => {
  const currentTask = useAtomValue(currentTaskAtom)
  const setSettingModalOpen = useSetAtom(settingModalOpenAtom)
  const setSettingModalFocusLogs = useSetAtom(settingModalFocusLogsAtom)

  if (!currentTask) {
    return null
  }

  const kindLabel = TASK_KIND_LABEL[currentTask.kind] || currentTask.kind
  const triggerLabel = TASK_TRIGGER_LABEL[currentTask.trigger] || currentTask.trigger
  const phaseLabel = TASK_PHASE_LABEL[currentTask.phase] || currentTask.phase
  const progressText = formatTaskProgress(currentTask)
  const total = currentTask.progress?.total ?? 0
  const done = currentTask.progress?.done ?? 0
  const percent = total > 0 ? Math.min(100, Math.max(0, Math.round((done / total) * 100))) : 0

  const handleClick = () => {
    setSettingModalFocusLogs(true)
    setSettingModalOpen(true)
  }

  return (
    <button
      type="button"
      className="relative flex items-center justify-between gap-[10px] w-full box-border py-[7px] px-[14px] border-0 border-t border-border bg-accent-soft text-text text-xs leading-[1.3] cursor-pointer shrink-0 text-left transition-opacity duration-150 ease-in-out hover:opacity-[0.92]"
      onClick={handleClick}
      aria-label={`正在执行 ${kindLabel}，点击查看进度`}
    >
      <span className="flex items-center gap-2 min-w-0 flex-1">
        <span className="w-[7px] h-[7px] rounded-full bg-accent shrink-0 animate-[pulse_1.4s_ease-in-out_infinite]" />
        <span className="text-accent font-semibold truncate">
          {kindLabel}（{triggerLabel}）
        </span>
      </span>
      <span className="flex items-center gap-2 shrink-0 text-text-secondary font-mono text-[11px]">
        <span>{progressText ? `${phaseLabel} ${progressText}` : phaseLabel}</span>
        <span className="text-text-muted font-sans text-[13px]">查看 ›</span>
      </span>
      {total > 0 && (
        <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-transparent pointer-events-none">
          <span
            className="block h-full bg-accent transition-[width] duration-200 ease-in-out"
            style={{ width: `${percent}%` }}
          />
        </span>
      )}
    </button>
  )
}

export default GlobalTaskIndicator
