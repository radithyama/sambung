import { randomUUID } from 'node:crypto';
import {
  mergeRegisters,
  latestTimestamp,
  parseHlc,
  type Channel,
  type ChatMessage,
  type Operation,
  type OpResult,
  type ServerEvent,
  type Suggestion,
  type TaskRecord,
  type TaskRegisters,
  type User,
} from '@sambung/shared';
import type { Database, Queryable } from './db.js';

/** Serialises writers, so sequence numbers become visible in order and no reader skips one. */
const EVENT_LOCK_ID = 7_264_001;
const MAX_CLOCK_LEAD_MS = 10 * 60 * 1000;

export type NewMessage = Extract<Operation, { kind: 'message.create' }>['message'] & {
  authorId: string;
};

export interface ApplyOutcome {
  results: OpResult[];
  newMessages: NewMessage[];
  changed: boolean;
}

type TaskRow = {
  id: string;
  channel_id: string;
  source_message_id: string | null;
  created_by: string;
  created_at: string | number;
  fields: TaskRegisters;
};

type SuggestionRow = {
  id: string;
  channel_id: string;
  message_id: string;
  title: string;
  assignee_id: string | null;
  due_date: string | null;
  state: Suggestion['state'];
};

const toTask = (row: TaskRow): TaskRecord => ({
  id: row.id,
  channelId: row.channel_id,
  sourceMessageId: row.source_message_id,
  createdBy: row.created_by,
  createdAt: Number(row.created_at),
  fields: row.fields,
});

const toSuggestion = (row: SuggestionRow): Suggestion => ({
  id: row.id,
  channelId: row.channel_id,
  messageId: row.message_id,
  title: row.title,
  assigneeId: row.assignee_id,
  dueDate: row.due_date,
  state: row.state,
});

/** All reads and writes of conversations and tasks. */
export class Workspace {
  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now,
  ) {}

  /** The people and channels one user is allowed to see. */
  async directoryFor(userId: string): Promise<{ users: User[]; channels: Channel[] }> {
    const channels = await this.db.query<{
      id: string;
      name: string;
      topic: string;
      member_ids: string[];
    }>(
      `SELECT c.id, c.name, c.topic, ARRAY_AGG(m.user_id::text) AS member_ids
       FROM channels c JOIN channel_members m ON m.channel_id = c.id
       WHERE c.id IN (SELECT channel_id FROM channel_members WHERE user_id = $1)
       GROUP BY c.id ORDER BY c.position, c.name`,
      [userId],
    );
    const users = await this.db.query<{ id: string; username: string; display_name: string }>(
      `SELECT DISTINCT u.id, u.username, u.display_name FROM users u
       JOIN channel_members m ON m.user_id = u.id
       WHERE u.id = $1 OR m.channel_id IN
         (SELECT channel_id FROM channel_members WHERE user_id = $1)
       ORDER BY u.display_name`,
      [userId],
    );
    return {
      channels: channels.map((c) => ({
        id: c.id,
        name: c.name,
        topic: c.topic,
        memberIds: c.member_ids,
      })),
      users: users.map((u) => ({ id: u.id, username: u.username, displayName: u.display_name })),
    };
  }

  async eventsAfter(cursor: number, channelIds: string[], limit: number): Promise<ServerEvent[]> {
    const rows = await this.db.query<{ seq: string | number; kind: string; payload: unknown }>(
      `SELECT seq, kind, payload FROM events
       WHERE seq > $1 AND channel_id = ANY($2::uuid[]) ORDER BY seq LIMIT $3`,
      [cursor, channelIds, limit],
    );
    return rows.map(
      (row) =>
        ({
          kind: row.kind,
          seq: Number(row.seq),
          [row.kind]: row.payload,
        }) as unknown as ServerEvent,
    );
  }

  /** Applies operations in order. Sending the same operation twice has no further effect. */
  async apply(user: User, ops: Operation[]): Promise<ApplyOutcome> {
    const outcome: ApplyOutcome = { results: [], newMessages: [], changed: false };
    for (const op of ops) {
      const { error, applied } = await this.db.transaction((tx) => this.applyOne(tx, user, op));
      outcome.results.push(
        error ? { opId: op.opId, ok: false, error } : { opId: op.opId, ok: true },
      );
      if (!applied) continue;
      outcome.changed = true;
      if (op.kind === 'message.create') {
        outcome.newMessages.push({ ...op.message, authorId: user.id });
      }
    }
    return outcome;
  }

  async recentMessages(channelId: string, limit: number): Promise<ChatMessage[]> {
    const rows = await this.db.query<{ payload: ChatMessage }>(
      `SELECT payload FROM events WHERE channel_id = $1 AND kind = 'message'
       ORDER BY seq DESC LIMIT $2`,
      [channelId, limit],
    );
    return rows.map((row) => row.payload).reverse();
  }

  async addSuggestion(
    input: Pick<Suggestion, 'channelId' | 'messageId' | 'title' | 'assigneeId' | 'dueDate'>,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await this.lockEvents(tx);
      const suggestion: Suggestion = { ...input, id: randomUUID(), state: 'open' };
      const inserted = await tx.query(
        `INSERT INTO suggestions (id, channel_id, message_id, title, assignee_id, due_date, state)
         VALUES ($1, $2, $3, $4, $5, $6, 'open') ON CONFLICT (message_id) DO NOTHING RETURNING id`,
        [
          suggestion.id,
          suggestion.channelId,
          suggestion.messageId,
          suggestion.title,
          suggestion.assigneeId,
          suggestion.dueDate,
        ],
      );
      if (inserted.length === 0) return false;
      await this.recordEvent(tx, suggestion.channelId, 'suggestion', suggestion);
      return true;
    });
  }

  private async applyOne(
    tx: Queryable,
    user: User,
    op: Operation,
  ): Promise<{ error?: NonNullable<OpResult['error']>; applied: boolean }> {
    await this.lockEvents(tx);
    const seen = await tx.query('SELECT 1 FROM applied_ops WHERE op_id = $1', [op.opId]);
    if (seen.length > 0) return { applied: false };

    const error = await this.write(tx, user, op);
    if (error) return { error, applied: false };
    await tx.query('INSERT INTO applied_ops (op_id, user_id) VALUES ($1, $2)', [op.opId, user.id]);
    return { applied: true };
  }

  private write(tx: Queryable, user: User, op: Operation): Promise<OpResult['error'] | undefined> {
    switch (op.kind) {
      case 'message.create':
        return this.createMessage(tx, user, op.message);
      case 'task.put':
        return this.putTask(tx, user, op.task);
      case 'suggestion.dismiss':
        return this.dismissSuggestion(tx, user, op.suggestionId);
    }
  }

  private async createMessage(
    tx: Queryable,
    user: User,
    input: Omit<NewMessage, 'authorId'>,
  ): Promise<OpResult['error'] | undefined> {
    if (!(await this.isMember(tx, input.channelId, user.id))) return 'forbidden';
    const message: ChatMessage = {
      id: input.id,
      channelId: input.channelId,
      authorId: user.id,
      body: input.body,
      sentAt: Math.min(input.sentAt, this.now()),
    };
    const inserted = await tx.query(
      `INSERT INTO messages (id, channel_id, author_id, body, sent_at)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (id) DO NOTHING RETURNING id`,
      [message.id, message.channelId, message.authorId, message.body, message.sentAt],
    );
    if (inserted.length === 0) return 'conflict';
    await this.recordEvent(tx, message.channelId, 'message', message);
    return undefined;
  }

  private async putTask(
    tx: Queryable,
    user: User,
    input: Omit<TaskRecord, 'createdBy'>,
  ): Promise<OpResult['error'] | undefined> {
    if (!(await this.isMember(tx, input.channelId, user.id))) return 'forbidden';
    // A timestamp far in the future would win every later merge.
    if (parseHlc(latestTimestamp(input.fields)).wall > this.now() + MAX_CLOCK_LEAD_MS) {
      return 'clock_skew';
    }
    const assignee = input.fields.assigneeId.value;
    if (assignee && !(await this.isMember(tx, input.channelId, assignee))) return 'forbidden';

    const [row] = await tx.query<TaskRow>('SELECT * FROM tasks WHERE id = $1', [input.id]);
    if (row && row.channel_id !== input.channelId) return 'forbidden';
    if (!row && input.sourceMessageId) {
      const source = await tx.query('SELECT 1 FROM messages WHERE id = $1 AND channel_id = $2', [
        input.sourceMessageId,
        input.channelId,
      ]);
      if (source.length === 0) return 'conflict';
    }

    const existing = row && toTask(row);
    const task: TaskRecord = existing
      ? { ...existing, fields: mergeRegisters(existing.fields, input.fields) }
      : { ...input, createdBy: user.id };
    await tx.query(
      `INSERT INTO tasks (id, channel_id, source_message_id, created_by, created_at, fields)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)
       ON CONFLICT (id) DO UPDATE SET fields = EXCLUDED.fields`,
      [
        task.id,
        task.channelId,
        task.sourceMessageId,
        task.createdBy,
        task.createdAt,
        JSON.stringify(task.fields),
      ],
    );
    await this.recordEvent(tx, task.channelId, 'task', task);
    if (!existing) await this.resolveSuggestion(tx, task.id, task.channelId, 'accepted');
    return undefined;
  }

  private async dismissSuggestion(
    tx: Queryable,
    user: User,
    suggestionId: string,
  ): Promise<OpResult['error'] | undefined> {
    const [row] = await tx.query<SuggestionRow>('SELECT * FROM suggestions WHERE id = $1', [
      suggestionId,
    ]);
    if (!row || !(await this.isMember(tx, row.channel_id, user.id))) return 'forbidden';
    await this.resolveSuggestion(tx, row.id, row.channel_id, 'dismissed');
    return undefined;
  }

  /** Accepting beats dismissing, so a task never exists beside a dismissed suggestion. */
  private async resolveSuggestion(
    tx: Queryable,
    id: string,
    channelId: string,
    state: 'accepted' | 'dismissed',
  ): Promise<void> {
    const [row] = await tx.query<SuggestionRow>(
      `UPDATE suggestions SET state = $3
       WHERE id = $1 AND channel_id = $2 AND state <> 'accepted' RETURNING *`,
      [id, channelId, state],
    );
    if (row) await this.recordEvent(tx, channelId, 'suggestion', toSuggestion(row));
  }

  private async isMember(tx: Queryable, channelId: string, userId: string): Promise<boolean> {
    const rows = await tx.query(
      'SELECT 1 FROM channel_members WHERE channel_id = $1 AND user_id = $2',
      [channelId, userId],
    );
    return rows.length > 0;
  }

  private async lockEvents(tx: Queryable): Promise<void> {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [EVENT_LOCK_ID]);
  }

  private async recordEvent(
    tx: Queryable,
    channelId: string,
    kind: ServerEvent['kind'],
    payload: ChatMessage | TaskRecord | Suggestion,
  ): Promise<void> {
    await tx.query('INSERT INTO events (channel_id, kind, payload) VALUES ($1, $2, $3::jsonb)', [
      channelId,
      kind,
      JSON.stringify(payload),
    ]);
  }
}
