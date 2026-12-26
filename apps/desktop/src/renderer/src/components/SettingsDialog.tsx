import { useId } from 'react';
import type { MessageKey } from '../../../common/i18n/index.js';
import { TEXT_SCALES, type Settings } from '../../../common/settings.js';
import { useCtrlKey, useText } from '../hooks.js';
import { changeSettings, openDialog, run, useStore } from '../store.js';
import { Modal } from './Modal.js';

const LANGUAGES: { value: Settings['language']; label: string | null }[] = [
  { value: 'system', label: null },
  { value: 'en', label: 'English' },
  { value: 'id', label: 'Bahasa Indonesia' },
];
const THEMES: { value: Settings['theme']; label: MessageKey }[] = [
  { value: 'system', label: 'themeSystem' },
  { value: 'light', label: 'themeLight' },
  { value: 'dark', label: 'themeDark' },
];
const SCALE_LABELS: MessageKey[] = ['textNormal', 'textLarge', 'textLarger', 'textLargest'];

export function SettingsDialog() {
  const { t } = useText();
  const ctrl = useCtrlKey();
  const settings = useStore((state) => state.settings);
  const version = useStore((state) => state.app?.version ?? '');
  const change = (patch: Partial<Settings>) => run(changeSettings(patch));

  const shortcuts: [MessageKey, string][] = [
    ['shortcutSearch', 'K'],
    ['shortcutTasks', 'J'],
    ['shortcutNewTask', 'N'],
    ['shortcutChannel', '1 – 9'],
    ['shortcutSettings', ','],
  ];

  return (
    <Modal title={t('settings')}>
      <div className="settings">
        <label className="field">
          {t('language')}
          <select
            value={settings.language}
            onChange={(event) => change({ language: event.target.value as Settings['language'] })}
          >
            {LANGUAGES.map(({ value, label }) => (
              <option key={value} value={value} lang={value === 'system' ? undefined : value}>
                {label ?? t('languageSystem')}
              </option>
            ))}
          </select>
        </label>

        <fieldset>
          <legend>{t('appearance')}</legend>
          <div className="choices">
            {THEMES.map(({ value, label }) => (
              <label key={value} className="choice">
                <input
                  type="radio"
                  name="theme"
                  checked={settings.theme === value}
                  onChange={() => change({ theme: value })}
                />
                {t(label)}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>{t('textSize')}</legend>
          <div className="choices">
            {TEXT_SCALES.map((scale, index) => (
              <label key={scale} className="choice">
                <input
                  type="radio"
                  name="text-size"
                  checked={settings.textScale === scale}
                  onChange={() => change({ textScale: scale })}
                />
                {t(SCALE_LABELS[index]!)}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend>{t('writing')}</legend>
          <Switch
            label={t('sendWithEnter')}
            help={t('sendWithEnterHelp', { ctrl })}
            checked={settings.sendWithEnter}
            onChange={(sendWithEnter) => change({ sendWithEnter })}
          />
        </fieldset>

        <fieldset>
          <legend>{t('notifications')}</legend>
          <Switch
            label={t('notificationsHelp')}
            checked={settings.notifications}
            onChange={(notifications) => change({ notifications })}
          />
          <Switch
            label={t('notificationPreview')}
            help={t('notificationPreviewHelp')}
            checked={settings.notificationPreview}
            disabled={!settings.notifications}
            onChange={(notificationPreview) => change({ notificationPreview })}
          />
          <Switch
            label={t('keepRunning')}
            help={t('keepRunningHelp')}
            checked={settings.keepRunning}
            onChange={(keepRunning) => change({ keepRunning })}
          />
        </fieldset>

        <section>
          <h3>{t('keyboardShortcuts')}</h3>
          <dl className="shortcuts">
            {shortcuts.map(([label, key]) => (
              <div key={label}>
                <dt>{t(label)}</dt>
                <dd>
                  <kbd>{ctrl}</kbd> <kbd>{key}</kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <footer className="settings-footer">
          <span className="muted">{t('version', { version })}</span>
          <button type="button" className="danger" onClick={() => openDialog({ type: 'signOut' })}>
            {t('signOut')}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

interface SwitchProps {
  label: string;
  help?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

function Switch({ label, help, checked, disabled, onChange }: SwitchProps) {
  const helpId = useId();
  return (
    <div className="switch-row">
      <label>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          disabled={disabled}
          aria-describedby={help && helpId}
          onChange={(event) => onChange(event.target.checked)}
        />
        {label}
      </label>
      {help && (
        <p id={helpId} className="muted">
          {help}
        </p>
      )}
    </div>
  );
}
