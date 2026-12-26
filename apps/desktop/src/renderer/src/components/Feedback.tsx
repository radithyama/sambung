import { bridge } from '../bridge.js';
import { useText } from '../hooks.js';
import { dismissToast, run, useStore, useWorkspace } from '../store.js';
import { useState } from 'react';

export function Toasts() {
  const { t } = useText();
  const toasts = useStore((state) => state.toasts);
  return (
    <div className="toasts" role="status">
      {toasts.map(({ id, text, undo }) => (
        <div key={id} className="toast">
          <span>{t(text)}</span>
          {undo && (
            <button
              type="button"
              onClick={() => {
                undo();
                dismissToast(id);
              }}
            >
              {t('undo')}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** Reads new messages aloud to screen readers without moving their focus. */
export function Announcer() {
  const { t } = useText();
  const { users } = useWorkspace();
  const message = useStore((state) => state.announcement);
  const name = users.find((user) => user.id === message?.authorId)?.displayName ?? '';
  return (
    <div className="visually-hidden" aria-live="polite">
      {message && t('newMessageFrom', { name, text: message.body })}
    </div>
  );
}

export function UpdateBanner() {
  const { t } = useText();
  const version = useStore((state) => state.app?.updateReady);
  const [postponed, setPostponed] = useState<string | null>(null);
  if (!version || version === postponed) return null;
  return (
    <div className="update-banner" role="status">
      <span>{t('updateReady', { version })}</span>
      <button type="button" className="primary" onClick={() => run(bridge.invoke('installUpdate'))}>
        {t('restartNow')}
      </button>
      <button type="button" onClick={() => setPostponed(version)}>
        {t('later')}
      </button>
    </div>
  );
}
