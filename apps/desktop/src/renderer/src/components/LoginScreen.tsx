import type { ServerInfo } from '@sambung/shared';
import { Eye, EyeOff } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { LoginResult } from '../../../common/api.js';
import type { MessageKey } from '../../../common/i18n/index.js';
import { bridge } from '../bridge.js';
import { useText } from '../hooks.js';
import { useStore } from '../store.js';
import { Avatar } from './Avatar.js';
import { Seam } from './Seam.js';

const ERRORS: Record<Extract<LoginResult, { ok: false }>['reason'], MessageKey> = {
  credentials: 'errorCredentials',
  unreachable: 'errorUnreachable',
  insecure_url: 'errorInsecure',
  too_many_attempts: 'errorTooMany',
};

export function LoginScreen() {
  const { t } = useText();
  const defaultServer = useStore((state) => state.app?.serverUrl ?? '');
  const [serverUrl, setServerUrl] = useState(defaultServer);
  const [demo, setDemo] = useState<ServerInfo['demo']>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      bridge
        .invoke('getServerInfo', { serverUrl })
        .then((info) => current && setDemo(info?.demo ?? null))
        .catch(() => current && setDemo(null));
    }, 300);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [serverUrl]);

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  const signIn = async (credentials: { username: string; password: string }) => {
    setBusy(true);
    setError(null);
    try {
      const result = await bridge.invoke('login', { serverUrl, ...credentials });
      if (!result.ok) setError(ERRORS[result.reason]);
    } catch {
      setError('somethingWrong');
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void signIn({ username, password });
  };

  return (
    <main className="login">
      <div className="login-inner">
        <Seam />
        <h1>{t('signInTitle')}</h1>
        <p className="muted">{t('signInIntro')}</p>
        {error && (
          <p ref={errorRef} className="form-error" role="alert" tabIndex={-1}>
            {t(error)}
          </p>
        )}
        {demo && (
          <section className="demo-accounts" aria-labelledby="demo-intro">
            <p id="demo-intro">{t('demoIntro')}</p>
            <div className="demo-buttons">
              {demo.accounts.map((account) => (
                <button
                  key={account.username}
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void signIn({ username: account.username, password: demo.password })
                  }
                >
                  <Avatar name={account.displayName} id={account.username} />
                  {account.displayName}
                </button>
              ))}
            </div>
          </section>
        )}
        <form onSubmit={submit} className="stack">
          <label className="field">
            {t('username')}
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
          </label>
          <div className="field">
            <label htmlFor="password">{t('password')}</label>
            <div className="input-with-button">
              <input
                id="password"
                type={passwordVisible ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="icon-button"
                aria-label={t(passwordVisible ? 'hidePassword' : 'showPassword')}
                onClick={() => setPasswordVisible(!passwordVisible)}
              >
                {passwordVisible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </button>
            </div>
          </div>
          <button type="submit" className="primary" disabled={busy}>
            {t(busy ? 'signingIn' : 'signIn')}
          </button>
          <details>
            <summary>{t('changeServer')}</summary>
            <label className="field">
              {t('serverAddress')}
              <input
                value={serverUrl}
                onChange={(event) => setServerUrl(event.target.value)}
                spellCheck={false}
                inputMode="url"
                required
              />
            </label>
          </details>
        </form>
      </div>
    </main>
  );
}
