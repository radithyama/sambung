import { bridge } from '../bridge.js';
import { useText } from '../hooks.js';
import { closeDialog, run, useStore } from '../store.js';
import { Modal } from './Modal.js';

export function SignOutDialog() {
  const { t, plural } = useText();
  const unsent = useStore((state) => state.connection.unsent);
  return (
    <Modal title={t('signOutTitle')}>
      <div className="stack">
        {unsent > 0 && <p className="form-error">{plural('signOutUnsent', unsent)}</p>}
        <p>{t('signOutHelp')}</p>
        <div className="button-row">
          <button type="button" className="danger" onClick={() => run(bridge.invoke('logout'))}>
            {t('signOut')}
          </button>
          <button type="button" onClick={closeDialog} data-autofocus>
            {t('cancel')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
