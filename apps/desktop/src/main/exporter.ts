import { taskValues, type TaskRecord } from '@sambung/shared';
import type { Directory, LocalMessage } from '../common/api.js';
import { translate, type Language } from '../common/i18n/index.js';

const UNKNOWN = '?';

const nameIn = (directory: Directory, userId: string | null) =>
  directory.users.find((user) => user.id === userId)?.displayName;

export function* conversationToMarkdown(
  channelName: string,
  messages: Iterable<LocalMessage>,
  directory: Directory,
  language: Language,
): Generator<string> {
  const format = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short' });
  yield `# ${channelName}\n`;
  for (const message of messages) {
    const name = nameIn(directory, message.authorId) ?? UNKNOWN;
    yield `\n**${name}** (${format.format(message.sentAt)})\n\n${message.body}\n`;
  }
}

/** Quotes a cell, and stops spreadsheets from running text that looks like a formula. */
function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function tasksToCsv(tasks: TaskRecord[], directory: Directory, language: Language): string {
  const text = (key: Parameters<typeof translate>[1]) => translate(language, key);
  const header = [
    text('taskTitle'),
    text('assignee'),
    text('dueDate'),
    text('status'),
    text('channelName'),
  ];
  const rows = tasks
    .map((task) => ({ task, values: taskValues(task) }))
    .filter(({ values }) => !values.deleted)
    .map(({ task, values }) => [
      values.title,
      nameIn(directory, values.assigneeId) ?? '',
      values.dueDate ?? '',
      text(values.status === 'done' ? 'statusDone' : 'statusOpen'),
      directory.channels.find((channel) => channel.id === task.channelId)?.name ?? '',
    ]);
  // The byte order mark makes Excel read accented letters correctly.
  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
