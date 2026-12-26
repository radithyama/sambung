import { MAX_TITLE_LENGTH, taskValues, type TaskRecord } from '@sambung/shared';
import { useState, type FormEvent } from 'react';
import { bridge } from '../bridge.js';
import { useText } from '../hooks.js';
import {
  closeDialog,
  createTask,
  deleteTask,
  run,
  useWorkspace,
  type TaskDraft,
} from '../store.js';
import { Modal } from './Modal.js';

export function draftFromTask(task: TaskRecord): TaskDraft {
  const { title, assigneeId, dueDate } = taskValues(task);
  return {
    taskId: task.id,
    channelId: task.channelId,
    title,
    assigneeId,
    dueDate,
    sourceMessageId: task.sourceMessageId,
    suggestionId: null,
  };
}

export function TaskDialog({ draft }: { draft: TaskDraft }) {
  const { t } = useText();
  const { users, channels } = useWorkspace();
  const [title, setTitle] = useState(draft.title);
  const [assigneeId, setAssigneeId] = useState(draft.assigneeId);
  const [dueDate, setDueDate] = useState(draft.dueDate);
  const { taskId } = draft;
  const memberIds = channels.find(({ id }) => id === draft.channelId)?.memberIds ?? [];

  const save = async () => {
    const edited = { title: title.trim(), assigneeId, dueDate };
    if (taskId) {
      // Only what was changed here, so someone else's edit meanwhile is kept.
      const patch = Object.fromEntries(
        Object.entries(edited).filter(
          ([key, value]) => value !== draft[key as keyof typeof edited],
        ),
      );
      await bridge.invoke('updateTask', { taskId, patch });
    } else {
      await createTask({ ...draft, ...edited });
    }
    closeDialog();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    run(save());
  };
  const remove = async (id: string) => {
    await deleteTask(id);
    closeDialog();
  };

  return (
    <Modal title={t(taskId ? 'editTask' : 'newTask')}>
      <form onSubmit={submit} className="stack">
        <label className="field">
          {t('taskTitle')}
          <input
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={MAX_TITLE_LENGTH}
            pattern=".*\S.*"
            required
            data-autofocus
          />
        </label>
        <label className="field">
          {t('assignee')}
          <select
            value={assigneeId ?? ''}
            onChange={(event) => setAssigneeId(event.target.value || null)}
          >
            <option value="">{t('nobody')}</option>
            {users
              .filter((user) => memberIds.includes(user.id))
              .map((user) => (
                <option key={user.id} value={user.id}>
                  {user.displayName}
                </option>
              ))}
          </select>
        </label>
        <label className="field">
          {t('dueDate')}
          <input
            type="date"
            value={dueDate ?? ''}
            max="9999-12-31"
            onChange={(event) => setDueDate(event.target.value || null)}
          />
        </label>
        <div className="button-row">
          <button type="submit" className="primary">
            {t(taskId ? 'saveTask' : 'createTask')}
          </button>
          <button type="button" onClick={closeDialog}>
            {t('cancel')}
          </button>
          {taskId && (
            <button type="button" className="danger push-end" onClick={() => run(remove(taskId))}>
              {t('deleteTask')}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
