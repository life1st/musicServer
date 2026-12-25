import * as React from 'react'
import { createPortal } from 'react-dom'
import cls from 'classnames'
import type { SemanticTaxonomy, SemanticTrackItem } from '../../API/semanticsApi'
import {
  MAX_MOODS,
  MAX_SCENES,
  MAX_SUB_GENRES,
  type PrimaryGenre,
  type SemanticEra,
  type SemanticLanguage,
  type SemanticMood,
  type SemanticScene,
  type SubGenre,
  type VocalType,
} from '../../../types/semantics'
import { toggleMultiValue, type DraftForm } from './helpers'

interface TrackTagEditorProps {
  editingItem: SemanticTrackItem
  draft: DraftForm
  taxonomy: SemanticTaxonomy
  isSaving: boolean
  onDraftChange: (next: DraftForm) => void
  onClose: () => void
  onSave: (musicId: string) => void
  onClear: (musicId: string) => void
}

const SCALE_FIELDS = [
  ['energy', '能量感 (1柔和 - 5炸裂)'],
  ['valence', '明亮度 (1忧郁 - 5欢快)'],
  ['tempo', '节奏速度 (1舒缓 - 5疾速)'],
] as const

const FIELD_BLOCK = 'flex flex-col gap-1.5'
const FIELD_LABEL = 'text-[12px] text-text-secondary font-medium'
const SELECT_INPUT =
  'border border-border bg-surface-elevated text-text rounded-[8px] px-[10px] py-1.5 text-[13px]'
const CHIP_BASE =
  'border rounded-full px-[10px] py-1 text-[12px] cursor-pointer transition-all duration-150'

export const TrackTagEditor: React.FC<TrackTagEditorProps> = ({
  editingItem,
  draft,
  taxonomy,
  isSaving,
  onDraftChange,
  onClose,
  onSave,
  onClear,
}) => {
  if (typeof document === 'undefined') return null

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] bg-overlay flex items-center justify-center p-4 box-border backdrop-blur-[4px]"
      role="dialog"
      aria-modal="true"
      aria-label="编辑语义标签"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div className="w-full max-w-[640px] max-h-[min(88vh,780px)] bg-bg text-text border border-border rounded-[var(--radius-lg,16px)] shadow-[var(--shadow-lg)] flex flex-col overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-[18px] py-[14px] bg-surface border-b border-border shrink-0">
          <div className="min-w-0 flex-1">
            <h3 className="text-[16px] font-semibold text-text m-0 truncate">
              {editingItem.music.title || '未命名歌曲'}
            </h3>
            <div className="text-[12px] text-text-secondary mt-[3px] truncate">
              {editingItem.music.artist || '未知歌手'}
              {editingItem.music.album ? ` · ${editingItem.music.album}` : ''}
            </div>
          </div>
          <button
            type="button"
            className="w-8 h-8 rounded-[var(--radius-pill,999px)] border-0 bg-transparent text-text-secondary inline-flex items-center justify-center cursor-pointer text-[18px] leading-none shrink-0 transition-colors duration-150 hover:enabled:bg-surface-elevated hover:enabled:text-text disabled:opacity-50 disabled:cursor-not-allowed"
            aria-label="关闭弹窗"
            disabled={isSaving}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-[18px] py-4 flex flex-col gap-[14px]">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-[10px]">
            <div className={FIELD_BLOCK}>
              <span className={FIELD_LABEL}>主风格</span>
              <select
                className={SELECT_INPUT}
                value={draft.primaryGenre}
                onChange={(e) =>
                  onDraftChange({ ...draft, primaryGenre: e.target.value as PrimaryGenre })
                }
              >
                {taxonomy.primaryGenres.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label} ({opt.value})
                  </option>
                ))}
              </select>
            </div>

            <div className={FIELD_BLOCK}>
              <span className={FIELD_LABEL}>语种</span>
              <select
                className={SELECT_INPUT}
                value={draft.language}
                onChange={(e) =>
                  onDraftChange({ ...draft, language: e.target.value as SemanticLanguage })
                }
              >
                {taxonomy.languages.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className={FIELD_BLOCK}>
              <span className={FIELD_LABEL}>人声类型</span>
              <select
                className={SELECT_INPUT}
                value={draft.vocalType}
                onChange={(e) =>
                  onDraftChange({ ...draft, vocalType: e.target.value as VocalType })
                }
              >
                {taxonomy.vocalTypes.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className={FIELD_BLOCK}>
              <span className={FIELD_LABEL}>年代</span>
              <select
                className={SELECT_INPUT}
                value={draft.era}
                onChange={(e) =>
                  onDraftChange({ ...draft, era: e.target.value as SemanticEra })
                }
              >
                {taxonomy.eras.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-[10px]">
            {SCALE_FIELDS.map(([field, label]) => (
              <div key={field} className={FIELD_BLOCK}>
                <span className={FIELD_LABEL}>{label}</span>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={cls(
                        'w-[30px] h-[28px] rounded-[6px] border text-[12px] cursor-pointer',
                        draft[field] === n
                          ? 'bg-accent border-accent text-white font-semibold'
                          : 'bg-surface border-border text-text'
                      )}
                      onClick={() => onDraftChange({ ...draft, [field]: n })}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className={FIELD_BLOCK}>
            <span className={FIELD_LABEL}>
              情绪（最多选 {MAX_MOODS} 个，已选 {draft.moods.length}）
            </span>
            <div className="flex flex-wrap gap-1.5">
              {taxonomy.moods.map((opt) => {
                const active = draft.moods.includes(opt.value as SemanticMood)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={cls(
                      CHIP_BASE,
                      active
                        ? 'bg-accent border-accent text-white'
                        : 'bg-surface border-border text-text'
                    )}
                    onClick={() =>
                      onDraftChange({
                        ...draft,
                        moods: toggleMultiValue(
                          draft.moods,
                          opt.value as SemanticMood,
                          MAX_MOODS
                        ),
                      })
                    }
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className={FIELD_BLOCK}>
            <span className={FIELD_LABEL}>
              场景（最多选 {MAX_SCENES} 个，已选 {draft.scenes.length}）
            </span>
            <div className="flex flex-wrap gap-1.5">
              {taxonomy.scenes.map((opt) => {
                const active = draft.scenes.includes(opt.value as SemanticScene)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={cls(
                      CHIP_BASE,
                      active
                        ? 'bg-accent border-accent text-white'
                        : 'bg-surface border-border text-text'
                    )}
                    onClick={() =>
                      onDraftChange({
                        ...draft,
                        scenes: toggleMultiValue(
                          draft.scenes,
                          opt.value as SemanticScene,
                          MAX_SCENES
                        ),
                      })
                    }
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className={FIELD_BLOCK}>
            <span className={FIELD_LABEL}>
              细分风格（可选，最多 {MAX_SUB_GENRES} 个，已选 {draft.subGenres.length}）
            </span>
            <div className="flex flex-wrap gap-1.5">
              {taxonomy.subGenres.map((opt) => {
                const active = draft.subGenres.includes(opt.value as SubGenre)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={cls(
                      CHIP_BASE,
                      active
                        ? 'bg-accent border-accent text-white'
                        : 'bg-surface border-border text-text'
                    )}
                    onClick={() =>
                      onDraftChange({
                        ...draft,
                        subGenres: toggleMultiValue(
                          draft.subGenres,
                          opt.value as SubGenre,
                          MAX_SUB_GENRES
                        ),
                      })
                    }
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 px-[18px] py-3 bg-surface border-t border-border shrink-0">
          {editingItem.semantics && (
            <button
              type="button"
              className="border border-[rgba(239,68,68,0.4)] bg-transparent text-danger rounded-[8px] px-3 py-1.5 text-[12px] cursor-pointer mr-auto disabled:opacity-55 disabled:cursor-not-allowed"
              disabled={isSaving}
              onClick={() => onClear(editingItem.music.id)}
            >
              清除标签
            </button>
          )}
          <button
            type="button"
            className="border border-border bg-surface-elevated text-text rounded-[8px] px-3 py-1.5 text-[12px] cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
            disabled={isSaving}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className="border-0 bg-accent text-white rounded-[8px] px-[14px] py-[7px] text-[13px] font-semibold cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
            disabled={isSaving}
            onClick={() => onSave(editingItem.music.id)}
          >
            {isSaving ? '保存中...' : '保存为人工标签'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
