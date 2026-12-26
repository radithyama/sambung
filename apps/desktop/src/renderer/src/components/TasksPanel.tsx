import { taskValues, type TaskRecord } from '@sambung/shared';
import { Download, MessageSquareText, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { bridge } from '../bridge.js';
import { useText } from '../hooks.js';
import {
  newTaskDraft,
  openChannel,
  openDialog,
  run,
  setTasksOpen,
  showToast,
  useStore,
  useWorkspace,
} from '../store.js';
import { DueDate } from './DueDate.js';
import { draftFromTask } from './TaskDialog.js';

/** Soonest deadline first, then tasks without one in the order they were made. */
function byUrgency(a: TaskRecord, b: TaskRecord): number {
  const [dueA, dueB] = [a.fields.dueDate.value ?? '9999', b.fields.dueDate.value ?? '9999'];
  return dueA === dueB ? a.createdAt - b.createdAt : dueA < dueB ? -1 : 1;
}

export function TasksPanel({ drawer, inert }: { drawer: boolean; inert: boolean }) {
  const { t } = useText();
  const { tasks } = useWorkspace();
  const channelId = useStore((state) => state.channelId);
  const [onlyThisChannel, setOnlyThisChannel] = useState(false);

  const visible = Object.values(tasks)
    .filter((task) => !task.fields.deleted.value)
    .filter((task) => !onlyThisChannel || task.channelId === channelId)
    .sort(byUrgency);
  const open = visible.filter((task) => task.fields.status.value === 'open');
  const done = visible.filter((task) => task.fields.status.value === 'done');

  const exportTasks = async () => {
    if (await bridge.invoke('exportTasks')) showToast('exported');
  };

  return (
    <aside
      className={`tasks-panel ${drawer ? 'drawer' : ''}`}
      aria-labelledby="tasks-heading"
      data-drawer="tasks"
      inert={inert}
    >
      <header>
        <h2 id="tasks-heading">{t('tasks')}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label={t('exportTasks')}
          title={t('exportTasks')}
          onClick={() => run(exportTasks())}
        >
          <Download aria-hidden="true" />
        </button>
        {drawer && (
          <button
            type="button"
            className="icon-button"
            aria-label={t('close')}
            onClick={() => setTasksOpen(false)}
          >
            <X aria-hidden="true" />
          </button>
        )}
      </header>
      <div className="tasks-controls">
        <select
          aria-label={t('showTasksFrom')}
          value={onlyThisChannel ? 'one' : 'all'}
          onChange={(event) => setOnlyThisChannel(event.target.value === 'one')}
        >
          <option value="all">{t('allChannels')}</option>
          <option value="one">{t('thisChannel')}</option>
        </select>
        <button
          type="button"
          className="primary"
          disabled={!channelId}
          onClick={() => channelId && openDialog({ type: 'task', draft: newTaskDraft(channelId) })}
        >
          <Plus aria-hidden="true" />
          {t('newTask')}
        </button>
      </div>
      <div className="tasks-scroll">
        {open.length === 0 && (
          <div className="empty">
            <p className="empty-title">{t(done.length > 0 ? 'allDone' : 'noTasks')}</p>
            {done.length === 0 && <p>{t('noTasksHelp')}</p>}
          </div>
        )}
        <TaskList tasks={open} />
        {done.length > 0 && (
          <details>
            <summary>{t('doneTasks', { count: done.length })}</summary>
            <TaskList tasks={done} />
          </details>
        )}
      </div>
    </aside>
  );
}

function TaskList({ tasks }: { tasks: TaskRecord[] }) {
  return (
    <ul className="task-list">
      {tasks.map((task) => (
        <TaskRow key={task.id} task={task} />
      ))}
    </ul>
  );
}

function TaskRow({ task }: { task: TaskRecord }) {
  const { t } = useText();
  const { users } = useWorkspace();
  const { title, assigneeId, dueDate, status } = taskValues(task);
  const done = status === 'done';
  const assignee = users.find((user) => user.id === assigneeId);
  const { sourceMessageId } = task;

  return (
    <li className="task" data-done={done}>
      <input
        type="checkbox"
        checked={done}
        aria-label={t(done ? 'markOpen' : 'markDone', { title })}
        onChange={() =>
          run(
            bridge.invoke('updateTask', {
              taskId: task.id,
              patch: { status: done ? 'open' : 'done' },
            }),
          )
        }
      />
      <button
        type="button"
        className="task-main"
        onClick={() => openDialog({ type: 'task', draft: draftFromTask(task) })}
      >
        <span className="task-title">{title}</span>
        <span className="task-details">
          <span>{assignee?.displayName ?? t('nobody')}</span>
          {dueDate && <DueDate date={dueDate} done={done} />}
        </span>
      </button>
      {sourceMessageId && (
        <button
          type="button"
          className="icon-button"
          aria-label={t('openSource')}
          title={t('openSource')}
          onClick={() => run(openChannel(task.channelId, sourceMessageId))}
        >
          <MessageSquareText aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
