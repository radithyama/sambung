import type { Channel } from '@sambung/shared';
import { ArrowDown } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { LocalMessage } from '../../../common/api.js';
import { bridge } from '../bridge.js';
import { daysFromToday, formatDate, localDate } from '../format.js';
import { useText } from '../hooks.js';
import { clearTarget, loadNewer, loadOlder, openChannel, run, useStore } from '../store.js';
import { MessageItem } from './MessageItem.js';

const LOAD_DISTANCE = 500;
const BOTTOM_TOLERANCE = 40;
const GROUP_WINDOW_MS = 5 * 60_000;

interface Entry {
  message: LocalMessage;
  /** Set on the first message of a day. */
  day: string | null;
  /** False when the same person wrote the previous message moments earlier. */
  startsGroup: boolean;
}

function arrange(messages: LocalMessage[]): Entry[] {
  return messages.map((message, index) => {
    const previous = messages[index - 1];
    const day = localDate(new Date(message.sentAt));
    const newDay = !previous || localDate(new Date(previous.sentAt)) !== day;
    const gap = previous ? Math.abs(message.sentAt - previous.sentAt) : Infinity;
    return {
      message,
      day: newDay ? day : null,
      startsGroup: newDay || previous.authorId !== message.authorId || gap > GROUP_WINDOW_MS,
    };
  });
}

export function MessageList({ channel }: { channel: Channel }) {
  const { t, language } = useText();
  const page = useStore((state) => state.page);
  const targetId = useStore((state) => state.targetId);
  const entries = useMemo(() => arrange(page.messages), [page.messages]);
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLOListElement>(null);
  const atBottom = useRef(true);
  const anchor = useRef<{ id: string; top: number } | null>(null);
  const [showJump, setShowJump] = useState(false);
  const { hasNewer } = page;

  const markReadIfSeen = useCallback(() => {
    if (atBottom.current && !hasNewer && document.hasFocus()) {
      run(bridge.invoke('markRead', { channelId: channel.id }));
    }
  }, [channel.id, hasNewer]);

  const onScroll = () => {
    const element = scroller.current;
    if (!element) return;
    const below = element.scrollHeight - element.scrollTop - element.clientHeight;
    const wasAtBottom = atBottom.current;
    atBottom.current = below < BOTTOM_TOLERANCE;
    setShowJump(hasNewer || below > element.clientHeight);
    if (element.scrollTop < LOAD_DISTANCE) run(loadOlder());
    if (below < LOAD_DISTANCE) run(loadNewer());
    if (atBottom.current && !wasAtBottom) markReadIfSeen();
    rememberAnchor();
  };

  const rememberAnchor = () => {
    const box = scroller.current?.getBoundingClientRect();
    if (!box) return;
    const items = scroller.current!.querySelectorAll<HTMLElement>('[data-message]');
    const first = [...items].find((item) => item.getBoundingClientRect().bottom > box.top);
    anchor.current = first
      ? { id: first.dataset['message']!, top: first.getBoundingClientRect().top }
      : null;
  };

  // After the list changes, either stay at the bottom or keep what was on screen in place.
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element || page.messages.length === 0) return;
    const find = (id: string) => element.querySelector<HTMLElement>(`[data-message="${id}"]`);
    if (targetId) {
      const target = find(targetId);
      target?.scrollIntoView({ block: 'center' });
      target?.focus({ preventScroll: true });
      atBottom.current = false;
    } else if (atBottom.current && !page.hasNewer) {
      element.scrollTop = element.scrollHeight;
    } else if (anchor.current) {
      const kept = find(anchor.current.id);
      if (kept) element.scrollTop += kept.getBoundingClientRect().top - anchor.current.top;
    }
    rememberAnchor();
  }, [page, targetId]);

  useEffect(markReadIfSeen, [page, markReadIfSeen]);
  useEffect(() => {
    window.addEventListener('focus', markReadIfSeen);
    return () => window.removeEventListener('focus', markReadIfSeen);
  }, [markReadIfSeen]);

  useEffect(() => {
    if (!targetId) return;
    const timer = window.setTimeout(clearTarget, 2500);
    return () => window.clearTimeout(timer);
  }, [targetId]);

  // Text size, window size and the composer all change how much room there is.
  useEffect(() => {
    const element = scroller.current;
    if (!element || !content.current) return;
    const observer = new ResizeObserver(() => {
      if (atBottom.current) element.scrollTop = element.scrollHeight;
    });
    observer.observe(element);
    observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  const jumpToNewest = () => {
    atBottom.current = true;
    if (hasNewer) run(openChannel(channel.id));
    else scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  };

  const dayLabel = (day: string) => {
    const distance = daysFromToday(day);
    if (distance === 0) return t('today');
    if (distance === -1) return t('yesterday');
    return formatDate(day, language);
  };

  return (
    <div className="message-area">
      <div
        ref={scroller}
        className="messages"
        onScroll={onScroll}
        tabIndex={0}
        role="region"
        aria-label={t('messagesIn', { channel: channel.name })}
      >
        {entries.length === 0 && (
          <div className="empty">
            <p className="empty-title">{t('emptyChannel')}</p>
            <p>{t('emptyChannelHelp')}</p>
          </div>
        )}
        <ol ref={content}>
          {entries.map(({ message, day, startsGroup }) => (
            <MessageItem
              key={message.id}
              message={message}
              dayLabel={day && dayLabel(day)}
              startsGroup={startsGroup}
              highlighted={message.id === targetId}
            />
          ))}
        </ol>
      </div>
      {showJump && (
        <button type="button" className="jump" onClick={jumpToNewest}>
          <ArrowDown aria-hidden="true" />
          {t('newMessages')}
        </button>
      )}
    </div>
  );
}
