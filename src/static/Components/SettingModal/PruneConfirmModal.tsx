import * as React from 'react'
import * as style from './SettingModal.module.less'
import type { PrunePreview } from '../../API'
import { confirm } from '../ModalBox/Confirm'

const CONFIRM_SAMPLE_LIMIT = 5

interface PruneConfirmContentProps {
  preview: PrunePreview
  kind: 'sync' | 'prune'
}

export const PruneConfirmContent: React.FC<PruneConfirmContentProps> = ({ preview, kind }) => {
  const samples = preview.samples.slice(0, CONFIRM_SAMPLE_LIMIT)
  return (
    <div className={style.previewConfirm}>
      <div className={style.previewSummary}>
        预计移除 {preview.total} 条记录（失效 {preview.missing} / 忽略 {preview.ignored} / 损坏 {preview.corrupt}）
      </div>
      {preview.skippedReason && (
        <div className={style.previewWarning}>
          {preview.skippedReason}，本次不会移除失效曲目记录。
        </div>
      )}
      {samples.length > 0 && (
        <ul className={style.previewSamples}>
          {samples.map((samplePath, idx) => (
            <li
              key={`${samplePath}-${idx}`}
              className={style.previewSampleItem}
              title={samplePath}
            >
              {samplePath}
            </li>
          ))}
          {preview.total > samples.length && (
            <li className={style.previewMore}>…等共 {preview.total} 条</li>
          )}
        </ul>
      )}
      <div className={style.previewNote}>
        {kind === 'sync'
          ? '同时会扫描全部曲库的新增与变更文件。'
          : '不会扫描新增文件。'}
      </div>
    </div>
  )
}

export function showPruneConfirmModal(options: {
  kind: 'sync' | 'prune'
  preview: PrunePreview | null
  onConfirm: () => void
}): void {
  const { kind, preview, onConfirm } = options
  const isSync = kind === 'sync'
  const confirmOptionText = isSync ? '开始完整同步' : '开始清理'
  const plainTitle = isSync
    ? '完整同步将扫描全部曲库，并删除磁盘上已不存在的曲目记录，确定继续吗？'
    : '仅清理失效记录将移除磁盘上已不存在的歌曲记录（不会扫描新增文件），确定继续吗？'

  if (preview) {
    confirm({
      title: isSync ? '确认执行完整同步？' : '确认清理失效记录？',
      content: <PruneConfirmContent preview={preview} kind={kind} />,
      options: [
        { text: confirmOptionText, action: onConfirm },
        { text: '取消', action: () => {} },
      ],
    })
    return
  }

  confirm({
    title: plainTitle,
    options: [
      { text: confirmOptionText, action: onConfirm },
      { text: '取消', action: () => {} },
    ],
  })
}
