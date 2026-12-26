import { taskTitleSchema, taskValues, type Suggestion } from '@sambung/shared';
import { Check, CircleAlert, Clock, Link, ListPlus } from 'lucide-react';
import { memo } from 'react';
import type { LocalMessage } from '../../../common/api.js';
import { bridge } from '../bridge.js';
import { formatTime, splitLinks } from '../format.js';
import { useText } from '../hooks.js';
import {
  createTask,
  newTaskDraft,
  openDialog,
  run,
  showToast,
  useStore,
  useWorkspace,
} from '../store.js';
import { Avatar } from './Avatar.js';
import { DueDate } from './DueDate.js';
import { draftFromTask } from './TaskDialog.js';

interface MessageItemProps {
  message: LocalMessage;
  dayLabel: string | null;
  startsGroup: boolean;
  highlighted: boolean;
}

export const MessageItem = memo(function MessageItem({
  message,
  dayLabel,
  startsGroup,
  highlighted,
}: MessageItemProps) {
  const { t, language } = useText();
  const { users } = useWorkspace();
  const suggestion = useStore((state) => state.workspace?.suggestions[message.id]);
  const author = users.find((user) => user.id === message.authorId);
  const name = author?.displayName ?? '?';
  const time = formatTime(message.sentAt, language);

  const copyLink = async () => {
    await bridge.invoke('copyMessageLink', { messageId: message.id });
    showToast('linkCopied');
  };
  const makeTask = () => {
    const title = taskTitleSchema.safeParse(message.body.split('\n')[0]!.slice(0, 200));
    const draft = newTaskDraft(message.channelId, {
      title: title.data ?? '',
      sourceMessageId: message.id,
    });
    openDialog({ type: 'task', draft });
  };

  return (
    <li>
      {dayLabel && <h2 className="day">{dayLabel}</h2>}
      <article
        className={`message ${startsGroup ? 'starts-group' : ''} ${highlighted ? 'highlighted' : ''}`}
        data-message={message.id}
        data-status={message.status}
        tabIndex={-1}
      >
        <div className="thread" aria-hidden="true">
          {startsGroup && <Avatar name={name} id={author?.username ?? message.authorId} />}
        </div>
        <div className="message-main">
          <p className={startsGroup ? 'message-meta' : 'visually-hidden'}>
            <span className="message-author">{name}</span>{' '}
            <time dateTime={new Date(message.sentAt).toISOString()}>{time}</time>
          </p>
          <p className="message-body">
            {splitLinks(message.body).map((part, index) =>
              index % 2 ? (
                <a key={index} href={part} target="_blank" rel="noreferrer">
                  {part}
                </a>
              ) : (
                part
              ),
            )}
          </p>
          <MessageStatus message={message} />
          <LinkedTasks messageId={message.id} />
          {suggestion && <SuggestionCard suggestion={suggestion} />}
        </div>
        {message.status === 'sent' && (
          <div className="message-actions">
            <button
              type="button"
              className="icon-button"
              aria-label={t('makeTask')}
              title={t('makeTask')}
              onClick={makeTask}
            >
              <ListPlus aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t('copyLink')}
              title={t('copyLink')}
              onClick={() => run(copyLink())}
            >
              <Link aria-hidden="true" />
            </button>
          </div>
        )}
      </article>
    </li>
  );
});

function MessageStatus({ message }: { message: LocalMessage }) {
  const { t } = useText();
  if (message.status === 'pending') {
    return (
      <p className="message-status">
        <Clock aria-hidden="true" />
        {t('messagePending')}
      </p>
    );
  }
  if (message.status === 'failed') {
    const messageId = message.id;
    return (
      <p className="message-status failed">
        <CircleAlert aria-hidden="true" />
        {t('messageFailed')}
        <button type="button" onClick={() => run(bridge.invoke('retryMessage', { messageId }))}>
          {t('retry')}
        </button>
        <button type="button" onClick={() => run(bridge.invoke('discardMessage', { messageId }))}>
          {t('removeMessage')}
        </button>
      </p>
    );
  }
  return null;
}

function LinkedTasks({ messageId }: { messageId: string }) {
  const { t } = useText();
  const { tasks } = useWorkspace();
  const linked = Object.values(tasks).filter(
    (task) => task.sourceMessageId === messageId && !task.fields.deleted.value,
  );
  return linked.map((task) => {
    const { title, status } = taskValues(task);
    return (
      <button
        key={task.id}
        type="button"
        className="linked-task"
        data-done={status === 'done'}
        onClick={() => openDialog({ type: 'task', draft: draftFromTask(task) })}
      >
        <Check aria-hidden="true" />
        {t('hasTask', { title })}
      </button>
    );
  });
}

function SuggestionCard({ suggestion }: { suggestion: Suggestion }) {
  const { t } = useText();
  const { users } = useWorkspace();
  const assignee = users.find((user) => user.id === suggestion.assigneeId);
  const draft = newTaskDraft(suggestion.channelId, {
    title: suggestion.title,
    assigneeId: suggestion.assigneeId,
    dueDate: suggestion.dueDate,
    sourceMessageId: suggestion.messageId,
    suggestionId: suggestion.id,
  });
  return (
    <section className="suggestion" aria-label={t('suggestedTask')}>
      <p className="suggestion-label">{t('suggestedTask')}</p>
      <p className="suggestion-title">{suggestion.title}</p>
      <p className="suggestion-details">
        <span>{assignee?.displayName ?? t('nobody')}</span>
        {suggestion.dueDate && <DueDate date={suggestion.dueDate} />}
      </p>
      <div className="button-row">
        <button type="button" className="primary" onClick={() => run(createTask(draft))}>
          {t('createTask')}
        </button>
        <button type="button" onClick={() => openDialog({ type: 'task', draft })}>
          {t('editFirst')}
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() => run(bridge.invoke('dismissSuggestion', { suggestionId: suggestion.id }))}
        >
          {t('dismiss')}
        </button>
      </div>
    </section>
  );
}
