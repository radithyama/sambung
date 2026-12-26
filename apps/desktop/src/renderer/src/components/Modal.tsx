import { X } from 'lucide-react';
import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useText } from '../hooks.js';
import { closeDialog } from '../store.js';

/** The browser's own dialog keeps focus inside, closes on Escape and returns focus. */
export function Modal({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useText();
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    // React's autoFocus runs too early here: showModal then moves focus to the close button.
    dialog?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => dialog?.close();
  }, []);

  return (
    <dialog ref={ref} className="modal" aria-labelledby={titleId} onCancel={closeDialog}>
      <header className="modal-header">
        <h2 id={titleId}>{title}</h2>
        <button type="button" className="icon-button" onClick={closeDialog} aria-label={t('close')}>
          <X aria-hidden="true" />
        </button>
      </header>
      {children}
    </dialog>
  );
}
