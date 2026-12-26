import { Cloud, CloudOff, RefreshCw, Search, Settings, TriangleAlert, X } from 'lucide-react';
import type { ConnectionStatus } from '../../../common/api.js';
import type { MessageKey } from '../../../common/i18n/index.js';
import { useCtrlKey, useText } from '../hooks.js';
import {
  changeSettings,
  openChannel,
  openDialog,
  run,
  setMenuOpen,
  useStore,
  useWorkspace,
} from '../store.js';
import { Avatar } from './Avatar.js';

export function Sidebar({ drawer, inert }: { drawer: boolean; inert: boolean }) {
  const { t, plural } = useText();
  const ctrl = useCtrlKey();
  const { channels, users, me, unread, onlineUserIds } = useWorkspace();
  const channelId = useStore((state) => state.channelId);

  return (
    <aside className={`sidebar ${drawer ? 'drawer' : ''}`} data-drawer="menu" inert={inert}>
      <div className="sidebar-top">
        <button
          type="button"
          className="search-button"
          onClick={() => openDialog({ type: 'search' })}
          aria-keyshortcuts="Control+K"
        >
          <Search aria-hidden="true" />
          <span>{t('search')}</span>
          <kbd>{ctrl} K</kbd>
        </button>
        {drawer && (
          <button
            type="button"
            className="icon-button"
            onClick={() => setMenuOpen(false)}
            aria-label={t('closeMenu')}
          >
            <X aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="sidebar-scroll">
        <nav aria-labelledby="channels-heading">
          <h2 id="channels-heading">{t('channels')}</h2>
          <ul>
            {channels.map((channel) => {
              const count = unread[channel.id] ?? 0;
              return (
                <li key={channel.id}>
                  <button
                    type="button"
                    className={`channel ${count > 0 ? 'has-unread' : ''}`}
                    aria-current={channel.id === channelId ? 'page' : undefined}
                    onClick={() => run(openChannel(channel.id))}
                  >
                    <span className="channel-name">{channel.name}</span>
                    {count > 0 && (
                      <>
                        <span className="badge" aria-hidden="true">
                          {count > 99 ? '99+' : count}
                        </span>
                        <span className="visually-hidden">{plural('unread', count)}</span>
                      </>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <section aria-labelledby="people-heading">
          <h2 id="people-heading">{t('people')}</h2>
          <ul>
            {users.map((user) => {
              const online = onlineUserIds.includes(user.id);
              return (
                <li key={user.id} className="person">
                  <Avatar name={user.displayName} id={user.username} />
                  <span>
                    {user.displayName}
                    {user.id === me.id && ` (${t('you')})`}
                  </span>
                  <span className={`presence ${online ? 'online' : ''}`} aria-hidden="true" />
                  <span className="visually-hidden">{t(online ? 'online' : 'offlinePerson')}</span>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <ConnectionPanel />
      <button
        type="button"
        className="settings-button"
        onClick={() => openDialog({ type: 'settings' })}
      >
        <Settings aria-hidden="true" />
        {t('settings')}
      </button>
    </aside>
  );
}

function describe({ state, catchingUp }: ConnectionStatus): {
  text: MessageKey;
  help?: MessageKey;
  Icon: typeof Cloud;
} {
  switch (state) {
    case 'online':
      return catchingUp
        ? { text: 'statusCatchingUp', Icon: RefreshCw }
        : { text: 'statusOnline', Icon: Cloud };
    case 'connecting':
      return { text: 'statusConnecting', Icon: RefreshCw };
    case 'offline':
      return { text: 'statusOffline', help: 'offlineHelp', Icon: CloudOff };
    case 'paused':
      return { text: 'statusPaused', help: 'offlineHelp', Icon: CloudOff };
    case 'outdated':
      return { text: 'statusOutdated', help: 'outdatedHelp', Icon: TriangleAlert };
  }
}

function ConnectionPanel() {
  const { t, plural } = useText();
  const connection = useStore((state) => state.connection);
  const paused = useStore((state) => state.settings.workOffline);
  const { text, help, Icon } = describe(connection);
  return (
    <section className="connection" data-state={connection.state}>
      <div role="status">
        <p className="connection-state">
          <Icon aria-hidden="true" />
          {t(text)}
        </p>
        {connection.unsent > 0 && connection.state !== 'online' && (
          <p>{plural('unsent', connection.unsent)}</p>
        )}
        {help && <p className="connection-help">{t(help)}</p>}
      </div>
      <button type="button" onClick={() => run(changeSettings({ workOffline: !paused }))}>
        {t(paused ? 'goOnline' : 'workOffline')}
      </button>
    </section>
  );
}
