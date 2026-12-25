import * as React from 'react'
import cls from 'classnames'
import * as style from './SettingModal.module.less'
import type { ThemeMode } from '../../utils/darkmodeHelper'

const THEME_OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
]

interface GeneralSectionProps {
  themeMode: ThemeMode
  dynamicCoverAccent: boolean
  losslessTranscode: boolean
  onThemeChange: (mode: ThemeMode) => void
  onToggleDynamicAccent: () => void
  onToggleLosslessTranscode: () => void
}

export const GeneralSection: React.FC<GeneralSectionProps> = ({
  themeMode,
  dynamicCoverAccent,
  losslessTranscode,
  onThemeChange,
  onToggleDynamicAccent,
  onToggleLosslessTranscode,
}) => (
  <>
    <section className={style.section}>
      <div className={style.sectionTitle}>外观</div>
      <div className={style.card}>
        <div className={style.rowColumn}>
          <div className={style.rowInfo}>
            <span className={style.rowLabel}>主题模式</span>
            <span className={style.rowDesc}>默认跟随系统，无法检测时回退浅色</span>
          </div>
          <div className={style.segmented} role="radiogroup" aria-label="主题模式">
            {THEME_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={themeMode === opt.value}
                className={cls(
                  style.segmentBtn,
                  themeMode === opt.value && style.segmentBtnActive
                )}
                onClick={() => onThemeChange(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className={style.row}>
          <div className={style.rowInfo}>
            <span className={style.rowLabel}>动态封面主题色</span>
            <span className={style.rowDesc}>根据当前播放的专辑封面自动适配界面强调色</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={dynamicCoverAccent}
            className={cls(style.switchBtn, dynamicCoverAccent && style.switchBtnOn)}
            onClick={onToggleDynamicAccent}
          >
            <span className={style.switchThumb} />
          </button>
        </div>
      </div>
    </section>

    <section className={style.section}>
      <div className={style.sectionTitle}>播放</div>
      <div className={style.card}>
        <div className={style.row}>
          <div className={style.rowInfo}>
            <span className={style.rowLabel}>无损音频自动转码</span>
            <span className={style.rowDesc}>
              大于 20MB 的无损音频自动转为 320kbps MP3 播放并缓存至服务端
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={losslessTranscode}
            className={cls(style.switchBtn, losslessTranscode && style.switchBtnOn)}
            onClick={onToggleLosslessTranscode}
          >
            <span className={style.switchThumb} />
          </button>
        </div>
      </div>
    </section>
  </>
)

interface IdentitySectionProps {
  userId: string
  onUserIdChange: (value: string) => void
  onSaveIdentity: () => void
}

export const IdentitySection: React.FC<IdentitySectionProps> = ({
  userId,
  onUserIdChange,
  onSaveIdentity,
}) => (
  <section className={style.section}>
    <div className={style.sectionTitle}>身份与统计</div>
    <div className={style.card}>
      <div className={style.rowColumn}>
        <div className={style.fieldGroup}>
          <label className={style.fieldLabel} htmlFor="setting-user-id">
            用户标识（可选）
          </label>
          <input
            id="setting-user-id"
            type="text"
            className={style.input}
            placeholder="用于播放统计归属（留空使用默认用户）"
            value={userId}
            onChange={(e) => onUserIdChange(e.target.value)}
          />
        </div>
        <div className={style.btnRow}>
          <button type="button" className={style.btnPrimary} onClick={onSaveIdentity}>
            保存配置
          </button>
        </div>
      </div>
    </div>
  </section>
)
