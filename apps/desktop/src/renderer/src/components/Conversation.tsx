import { Download, ListTodo, Menu } from 'lucide-react';
import { bridge } from '../bridge.js';
import { useText } from '../hooks.js';
import { run, setMenuOpen, setTasksOpen, showToast, useStore, useWorkspace } from '../store.js';
import { taskValues } from '@sambung/shared';
import { Composer } from './Composer.js';
import { MessageList } from './MessageList.js';

export function Conversation({
  showMenuButton,
  inert,
}: {
  showMenuButton: boolean;
  inert: boolean;
}) {
  const { t, plural } = useText();
  const { channels, unread, tasks } = useWorkspace();
  const channelId = useStore((state) => state.channelId);
  const tasksOpen = useStore((state) => state.tasksOpen);
  const channel = channels.find(({ id }) => id === channelId);
  if (!channel) return <main className="conversation" />;

  const otherUnread = Object.values(unread).reduce((sum, count) => sum + count, 0);
  const openTasks = Object.values(tasks)
    .map(taskValues)
    .filter((task) => !task.deleted && task.status === 'open').length;

  const exportConversation = async () => {
    if (await bridge.invoke('exportConversation', { channelId: channel.id })) showToast('exported');
  };

  return (
    <main className="conversation" inert={inert}>
      <header className="conversation-header">
        {showMenuButton && (
          <button
            type="button"
            className="icon-button"
            onClick={() => setMenuOpen(true)}
            aria-label={
              otherUnread > 0 ? `${t('openMenu')}, ${plural('unread', otherUnread)}` : t('openMenu')
            }
          >
            <Menu aria-hidden="true" />
            {otherUnread > 0 && <span className="dot" />}
          </button>
        )}
        <div className="conversation-title">
          <h1>{channel.name}</h1>
          {channel.topic && <p className="muted">{channel.topic}</p>}
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label={t('exportConversation')}
          title={t('exportConversation')}
          onClick={() => run(exportConversation())}
        >
          <Download aria-hidden="true" />
        </button>
        <button
          type="button"
          className="toggle"
          aria-expanded={tasksOpen}
          aria-keyshortcuts="Control+J"
          onClick={() => setTasksOpen(!tasksOpen)}
        >
          <ListTodo aria-hidden="true" />
          {t('tasks')}
          {openTasks > 0 && <span className="count">{openTasks}</span>}
        </button>
      </header>
      <MessageList key={channel.id} channel={channel} />
      <Composer key={`composer-${channel.id}`} channel={channel} />
    </main>
  );
}
