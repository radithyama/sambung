import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { SearchHit } from '../../../common/api.js';
import { bridge } from '../bridge.js';
import { formatDate, localDate } from '../format.js';
import { useText } from '../hooks.js';
import { openChannel, run, useWorkspace } from '../store.js';
import { Modal } from './Modal.js';

const MAX_RESULTS = 50;

export function SearchDialog() {
  const { t, plural, language } = useText();
  const { users, channels } = useWorkspace();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; hits: SearchHit[] } | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      if (!query.trim()) return setFound(null);
      run(
        bridge.invoke('search', { query }).then((hits) => {
          if (current) setFound({ query, hits });
        }),
      );
    }, 80);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const moveFocus = (event: KeyboardEvent) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const buttons = [...(list.current?.querySelectorAll('button') ?? [])];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = index + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) input.current?.focus();
    else buttons[next]?.focus();
    event.preventDefault();
  };

  const count = found?.hits.length ?? 0;
  const summary = !found
    ? t('searchHelp')
    : count === 0
      ? t('noResults', { query: found.query })
      : count === MAX_RESULTS
        ? t('results_many', { count })
        : plural('results', count);

  return (
    <Modal title={t('searchMessages')}>
      <div className="search" onKeyDown={moveFocus}>
        <input
          ref={input}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          aria-label={t('searchMessages')}
          maxLength={200}
          data-autofocus
        />
        <p className="muted" role="status">
          {summary}
        </p>
        <ul ref={list} className="search-results">
          {found?.hits.map(({ message, parts }) => (
            <li key={message.id}>
              <button type="button" onClick={() => run(openChannel(message.channelId, message.id))}>
                <span className="search-meta">
                  <strong>{users.find(({ id }) => id === message.authorId)?.displayName}</strong>
                  <span>{channels.find(({ id }) => id === message.channelId)?.name}</span>
                  <span>{formatDate(localDate(new Date(message.sentAt)), language)}</span>
                </span>
                <span>
                  {parts.map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
