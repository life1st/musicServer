import * as React from 'react'
import { createPortal } from 'react-dom'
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
import * as style from '../SemanticsMaintenance.module.less'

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
      className={style.modalOverlay}
      role="dialog"
      aria-modal="true"
      aria-label="编辑语义标签"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose()
        }
      }}
    >
      <div className={style.modal}>
        <div className={style.modalHeader}>
          <div className={style.modalTitleWrap}>
            <h3 className={style.modalTitle}>{editingItem.music.title || '未命名歌曲'}</h3>
            <div className={style.modalSub}>
              {editingItem.music.artist || '未知歌手'}
              {editingItem.music.album ? ` · ${editingItem.music.album}` : ''}
            </div>
          </div>
          <button
            type="button"
            className={style.modalCloseBtn}
            aria-label="关闭弹窗"
            disabled={isSaving}
            onClick={onClose}
          >
            ✕
          </button>
        </div>

        <div className={style.modalBody}>
          <div className={style.fieldGrid}>
            <div className={style.fieldBlock}>
              <span className={style.fieldLabel}>主风格</span>
              <select
                className={style.selectInput}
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

            <div className={style.fieldBlock}>
              <span className={style.fieldLabel}>语种</span>
              <select
                className={style.selectInput}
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

            <div className={style.fieldBlock}>
              <span className={style.fieldLabel}>人声类型</span>
              <select
                className={style.selectInput}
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

            <div className={style.fieldBlock}>
              <span className={style.fieldLabel}>年代</span>
              <select
                className={style.selectInput}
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

          <div className={style.fieldGrid}>
            {SCALE_FIELDS.map(([field, label]) => (
              <div key={field} className={style.fieldBlock}>
                <span className={style.fieldLabel}>{label}</span>
                <div className={style.scaleRow}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      className={`${style.scaleBtn} ${
                        draft[field] === n ? style.scaleBtnActive : ''
                      }`}
                      onClick={() => onDraftChange({ ...draft, [field]: n })}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>

          <div className={style.fieldBlock}>
            <span className={style.fieldLabel}>
              情绪（最多选 {MAX_MOODS} 个，已选 {draft.moods.length}）
            </span>
            <div className={style.chipWrap}>
              {taxonomy.moods.map((opt) => {
                const active = draft.moods.includes(opt.value as SemanticMood)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={`${style.chip} ${active ? style.chipActive : ''}`}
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

          <div className={style.fieldBlock}>
            <span className={style.fieldLabel}>
              场景（最多选 {MAX_SCENES} 个，已选 {draft.scenes.length}）
            </span>
            <div className={style.chipWrap}>
              {taxonomy.scenes.map((opt) => {
                const active = draft.scenes.includes(opt.value as SemanticScene)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={`${style.chip} ${active ? style.chipActive : ''}`}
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

          <div className={style.fieldBlock}>
            <span className={style.fieldLabel}>
              细分风格（可选，最多 {MAX_SUB_GENRES} 个，已选 {draft.subGenres.length}）
            </span>
            <div className={style.chipWrap}>
              {taxonomy.subGenres.map((opt) => {
                const active = draft.subGenres.includes(opt.value as SubGenre)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={`${style.chip} ${active ? style.chipActive : ''}`}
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

        <div className={style.modalFooter}>
          {editingItem.semantics && (
            <button
              type="button"
              className={style.dangerBtn}
              disabled={isSaving}
              onClick={() => onClear(editingItem.music.id)}
            >
              清除标签
            </button>
          )}
          <button
            type="button"
            className={style.secondaryBtn}
            disabled={isSaving}
            onClick={onClose}
          >
            取消
          </button>
          <button
            type="button"
            className={style.primaryBtn}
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
