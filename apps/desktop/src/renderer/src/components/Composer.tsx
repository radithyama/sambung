import { MAX_MESSAGE_LENGTH, type Channel } from '@sambung/shared';
import { SendHorizontal } from 'lucide-react';
import { useEffect, useRef, type FormEvent, type KeyboardEvent } from 'react';
import { bridge } from '../bridge.js';
import { useCtrlKey, useText } from '../hooks.js';
import { run, sendMessage, setDraft, useStore, useWorkspace } from '../store.js';

const SHOW_COUNT_BELOW = 200;

export function Composer({ channel }: { channel: Channel }) {
  const { t } = useText();
  const ctrl = useCtrlKey();
  const text = useStore((state) => state.drafts[channel.id] ?? '');
  const sendWithEnter = useStore((state) => state.settings.sendWithEnter);
  const input = useRef<HTMLTextAreaElement>(null);
  const remaining = MAX_MESSAGE_LENGTH - text.trim().length;
  const canSend = text.trim().length > 0 && remaining >= 0;

  useEffect(() => {
    // Not while a message elsewhere on screen is being pointed out.
    if (!useStore.getState().targetId) input.current?.focus();
  }, []);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (canSend) run(sendMessage(channel.id, text));
    input.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    // Enter also confirms a word in Japanese, Chinese and Korean keyboards.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    const modifier = event.ctrlKey || event.metaKey;
    if (modifier || (sendWithEnter && !event.shiftKey)) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <form className="composer" onSubmit={submit}>
      <TypingIndicator channelId={channel.id} />
      <div className="composer-box">
        <textarea
          ref={input}
          id="composer"
          rows={1}
          value={text}
          placeholder={t('messagePlaceholder', { channel: channel.name })}
          aria-label={t('messagePlaceholder', { channel: channel.name })}
          aria-describedby="composer-hint"
          aria-invalid={remaining < 0}
          onKeyDown={onKeyDown}
          onChange={(event) => {
            setDraft(channel.id, event.target.value);
            if (event.target.value.trim()) {
              run(bridge.invoke('setTyping', { channelId: channel.id }));
            }
          }}
        />
        <button type="submit" className="primary" disabled={!canSend}>
          <SendHorizontal aria-hidden="true" />
          {t('send')}
        </button>
      </div>
      <p id="composer-hint" className={`hint ${remaining < 0 ? 'error' : ''}`}>
        {remaining < 0
          ? t('tooLong', { count: -remaining })
          : remaining < SHOW_COUNT_BELOW
            ? t('charactersLeft', { count: remaining })
            : t(sendWithEnter ? 'enterToSend' : 'ctrlEnterToSend', { ctrl })}
      </p>
    </form>
  );
}

function TypingIndicator({ channelId }: { channelId: string }) {
  const { plural, language } = useText();
  const { users } = useWorkspace();
  const typing = useStore((state) => state.typing[channelId]);
  const names = users
    .filter((user) => typing?.includes(user.id))
    .map((user) => user.displayName.split(' ')[0]!);
  return (
    <p className="typing" aria-live="off">
      {names.length > 0 &&
        plural('typing', names.length, {
          names: new Intl.ListFormat(language).format(names),
        })}
    </p>
  );
}
