import * as React from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import * as style from './styles/GlobalTaskIndicator.module.less'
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
      className={style.bar}
      onClick={handleClick}
      aria-label={`正在执行 ${kindLabel}，点击查看进度`}
    >
      <span className={style.left}>
        <span className={style.dot} />
        <span className={style.label}>
          {kindLabel}（{triggerLabel}）
        </span>
      </span>
      <span className={style.right}>
        <span>{progressText ? `${phaseLabel} ${progressText}` : phaseLabel}</span>
        <span className={style.arrow}>查看 ›</span>
      </span>
      {total > 0 && (
        <span className={style.progressTrack}>
          <span className={style.progressFill} style={{ width: `${percent}%` }} />
        </span>
      )}
    </button>
  )
}

export default GlobalTaskIndicator
