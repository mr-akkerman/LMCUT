// The header's mode switch (ADR 0169): Screening | Editing, one pressed.
import { useTranslation } from 'react-i18next'
import { EyeIcon, ScissorsIcon } from 'lucide-react'
import { AppIcon } from '@/components/AppIcon'
import { useEffectiveBindings } from '../shortcuts/bindings-context'
import { resolveAccelerator } from '../shortcuts/match'
import { SHELL_MODES, type ShellMode } from '../../shared/shell'
import { setShellMode, useShellMode } from './shellStore'

const ICONS = { screening: EyeIcon, editing: ScissorsIcon } as const

export function ModeSwitch() {
  const { t } = useTranslation()
  const mode = useShellMode()
  // Each button names the key that opens its own mode.
  const bindings: Record<ShellMode, string | null> = {
    screening: useEffectiveBindings('goToScreening'),
    editing: useEffectiveBindings('goToEditing'),
  }
  const hint = (m: ShellMode) => {
    const binding = bindings[m]
    return binding
      ? t('shell.switch_hint', { mode: t(`shell.mode.${m}`), key: resolveAccelerator(binding) })
      : t(`shell.mode.${m}`)
  }
  return (
    <div className="shell-mode-switch" role="group" aria-label={t('shell.switch_label')}>
      {SHELL_MODES.map(m => (
        <button
          key={m}
          type="button"
          className="shell-mode-button"
          data-mode={m}
          aria-pressed={mode === m}
          // The label hides in a compact header; the name stays.
          aria-label={t(`shell.mode.${m}`)}
          title={hint(m)}
          onClick={() => setShellMode(m)}
        >
          <AppIcon icon={ICONS[m]} size="body" aria-hidden />
          <span className="shell-mode-label">{t(`shell.mode.${m}`)}</span>
        </button>
      ))}
    </div>
  )
}
