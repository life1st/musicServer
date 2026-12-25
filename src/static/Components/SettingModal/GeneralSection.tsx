import * as React from 'react'
import cls from 'classnames'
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

const BTN_PRIMARY =
  'border-0 rounded-[var(--radius-sm)] bg-accent text-white text-[13px] font-medium px-[14px] py-[7px] cursor-pointer transition-[opacity,transform] duration-150 hover:enabled:opacity-90 active:enabled:scale-[0.98] disabled:opacity-55 disabled:cursor-not-allowed'

export const GeneralSection: React.FC<GeneralSectionProps> = ({
  themeMode,
  dynamicCoverAccent,
  losslessTranscode,
  onThemeChange,
  onToggleDynamicAccent,
  onToggleLosslessTranscode,
}) => (
  <>
    <section className="flex flex-col gap-2">
      <div className="text-[12px] font-semibold text-text-muted px-1 tracking-[0.02em]">外观</div>
      <div className="bg-surface border border-border rounded-[var(--radius-md)] overflow-hidden">
        <div className="flex flex-col gap-[10px] px-[14px] py-3 border-b border-border last:border-b-0">
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <span className="text-[14px] font-medium text-text">主题模式</span>
            <span className="text-[12px] text-text-secondary leading-[1.4]">默认跟随系统，无法检测时回退浅色</span>
          </div>
          <div
            className="grid grid-cols-3 gap-1 p-[3px] rounded-[var(--radius-sm)] bg-surface-elevated"
            role="radiogroup"
            aria-label="主题模式"
          >
            {THEME_OPTIONS.map((opt) => {
              const active = themeMode === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={cls(
                    'border-0 text-[13px] px-[10px] py-[7px] rounded-[var(--radius-xs)] cursor-pointer transition-all duration-150',
                    active
                      ? 'bg-surface text-accent font-semibold shadow-[var(--shadow-sm)]'
                      : 'bg-transparent text-text-secondary font-medium hover:text-text'
                  )}
                  onClick={() => onThemeChange(opt.value)}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 px-[14px] py-3 border-b border-border last:border-b-0">
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <span className="text-[14px] font-medium text-text">动态封面主题色</span>
            <span className="text-[12px] text-text-secondary leading-[1.4]">根据当前播放的专辑封面自动适配界面强调色</span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={dynamicCoverAccent}
            className={cls(
              'relative w-[44px] h-6 rounded-[var(--radius-pill)] border-0 cursor-pointer shrink-0 p-0 transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed',
              dynamicCoverAccent ? 'bg-accent' : 'bg-[var(--switch-track-off)]'
            )}
            onClick={onToggleDynamicAccent}
          >
            <span
              className={cls(
                'absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] shadow-[0_1px_3px_rgba(0,0,0,0.25)]',
                dynamicCoverAccent
                  ? 'translate-x-5 bg-[var(--switch-thumb-on)]'
                  : 'bg-[var(--switch-thumb-off)]'
              )}
            />
          </button>
        </div>
      </div>
    </section>

    <section className="flex flex-col gap-2">
      <div className="text-[12px] font-semibold text-text-muted px-1 tracking-[0.02em]">播放</div>
      <div className="bg-surface border border-border rounded-[var(--radius-md)] overflow-hidden">
        <div className="flex items-center justify-between gap-3 px-[14px] py-3 border-b border-border last:border-b-0">
          <div className="flex-1 min-w-0 flex flex-col gap-0.5">
            <span className="text-[14px] font-medium text-text">无损音频自动转码</span>
            <span className="text-[12px] text-text-secondary leading-[1.4]">
              大于 20MB 的无损音频自动转为 320kbps MP3 播放并缓存至服务端
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={losslessTranscode}
            className={cls(
              'relative w-[44px] h-6 rounded-[var(--radius-pill)] border-0 cursor-pointer shrink-0 p-0 transition-colors duration-200 disabled:opacity-50 disabled:cursor-not-allowed',
              losslessTranscode ? 'bg-accent' : 'bg-[var(--switch-track-off)]'
            )}
            onClick={onToggleLosslessTranscode}
          >
            <span
              className={cls(
                'absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-[transform,background-color] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] shadow-[0_1px_3px_rgba(0,0,0,0.25)]',
                losslessTranscode
                  ? 'translate-x-5 bg-[var(--switch-thumb-on)]'
                  : 'bg-[var(--switch-thumb-off)]'
              )}
            />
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
  <section className="flex flex-col gap-2">
    <div className="text-[12px] font-semibold text-text-muted px-1 tracking-[0.02em]">身份与统计</div>
    <div className="bg-surface border border-border rounded-[var(--radius-md)] overflow-hidden">
      <div className="flex flex-col gap-[10px] px-[14px] py-3 border-b border-border last:border-b-0">
        <div className="flex flex-col gap-1.5">
          <label className="text-[12px] font-medium text-text-secondary" htmlFor="setting-user-id">
            用户标识（可选）
          </label>
          <input
            id="setting-user-id"
            type="text"
            className="w-full box-border h-9 px-[10px] rounded-[var(--radius-sm)] border border-border bg-surface-elevated text-text text-[13px] outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-text-muted focus:border-accent focus:shadow-[0_0_0_2px_var(--accent-soft)]"
            placeholder="用于播放统计归属（留空使用默认用户）"
            value={userId}
            onChange={(e) => onUserIdChange(e.target.value)}
          />
        </div>
        <div className="flex items-center flex-wrap gap-2">
          <button type="button" className={BTN_PRIMARY} onClick={onSaveIdentity}>
            保存配置
          </button>
        </div>
      </div>
    </div>
  </section>
)
