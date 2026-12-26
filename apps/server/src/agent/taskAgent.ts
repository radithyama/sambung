import type { FastifyBaseLogger } from 'fastify';
import { taskTitleSchema } from '@sambung/shared';
import type { NewMessage, Workspace } from '../workspace.js';
import type { TaskExtractor } from './types.js';

const CONTEXT_MESSAGES = 12;
const MAX_QUEUE = 200;
const MIN_CONFIDENCE = 0.6;
const MIN_WORDS = 3;

interface TaskAgentOptions {
  workspace: Workspace;
  extractor: TaskExtractor;
  log: FastifyBaseLogger;
  onSuggestion: () => void;
}

/**
 * Reads new messages in the background and suggests tasks. It never creates one:
 * a person has to accept the suggestion. Chat keeps working if this fails.
 */
export class TaskAgent {
  private queued = 0;
  private closed = false;
  private work = Promise.resolve();

  constructor(private readonly options: TaskAgentOptions) {}

  enqueue(message: NewMessage): void {
    if (this.closed || message.body.trim().split(/\s+/).length < MIN_WORDS) return;
    if (this.queued >= MAX_QUEUE) {
      this.options.log.warn('task suggestions are falling behind, skipping a message');
      return;
    }
    this.queued += 1;
    this.work = this.work
      .then(() => (this.closed ? undefined : this.process(message)))
      .catch((error: unknown) => {
        this.options.log.warn({ err: error }, 'could not look for a task');
      })
      .finally(() => {
        this.queued -= 1;
      });
  }

  async close(): Promise<void> {
    this.closed = true;
    await this.work;
  }

  private async process(message: NewMessage): Promise<void> {
    const { workspace, extractor, onSuggestion } = this.options;
    const [recent, directory] = await Promise.all([
      workspace.recentMessages(message.channelId, CONTEXT_MESSAGES + 1),
      workspace.directoryFor(message.authorId),
    ]);
    const channel = directory.channels.find(({ id }) => id === message.channelId);
    if (!channel) return;
    const members = directory.users.filter((user) => channel.memberIds.includes(user.id));

    const found = await extractor.extract({
      message,
      context: recent.filter(({ id }) => id !== message.id),
      members,
      localDate: localDateOf(message.sentAt, message.utcOffsetMinutes),
    });
    if (!found || found.confidence < MIN_CONFIDENCE) return;
    const title = taskTitleSchema.safeParse(found.title);
    if (!title.success) return;

    const added = await workspace.addSuggestion({
      channelId: message.channelId,
      messageId: message.id,
      title: title.data,
      assigneeId: found.assigneeId,
      dueDate: found.dueDate,
    });
    if (added) onSuggestion();
  }
}

export function localDateOf(epochMs: number, utcOffsetMinutes: number): string {
  return new Date(epochMs + utcOffsetMinutes * 60_000).toISOString().slice(0, 10);
}
