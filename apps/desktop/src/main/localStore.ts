import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import {
  mergeRegisters,
  type Channel,
  type Operation,
  type OpResult,
  type ServerEvent,
  type Suggestion,
  type TaskRecord,
  type User,
} from '@sambung/shared';
import type { Directory, LocalMessage, MessagePage, SearchHit } from '../common/api.js';

const PAGE_SIZE = 60;
const MAX_UNREAD = 100;
const SEARCH_LIMIT = 50;
/** Unsent messages sort after everything the server has numbered. */
const UNSENT_BASE = 2 ** 52;
const MARK = '\u0001';

const MIGRATIONS = [
  `
  CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE messages (
    row INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    channel_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    body TEXT NOT NULL,
    sent_at INTEGER NOT NULL,
    position INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'sent', 'failed'))
  );
  CREATE INDEX messages_by_position ON messages (channel_id, position);
  CREATE VIRTUAL TABLE messages_fts USING fts5(
    body, content='messages', content_rowid='row', tokenize='unicode61 remove_diacritics 2'
  );
  CREATE TRIGGER messages_added AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts (rowid, body) VALUES (new.row, new.body);
  END;
  CREATE TRIGGER messages_deleted AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts (messages_fts, rowid, body) VALUES ('delete', old.row, old.body);
  END;
  CREATE TABLE tasks (id TEXT PRIMARY KEY, record TEXT NOT NULL) WITHOUT ROWID;
  CREATE TABLE suggestions (
    id TEXT PRIMARY KEY, state TEXT NOT NULL, record TEXT NOT NULL
  ) WITHOUT ROWID;
  CREATE TABLE outbox (
    position INTEGER PRIMARY KEY AUTOINCREMENT,
    op_id TEXT NOT NULL UNIQUE,
    message_id TEXT,
    op TEXT NOT NULL,
    held INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE reads (channel_id TEXT PRIMARY KEY, position INTEGER NOT NULL) WITHOUT ROWID;
  `,
];

export interface Changes {
  messages: LocalMessage[];
  tasks: TaskRecord[];
  suggestions: Suggestion[];
}

interface MessageRow {
  id: string;
  channel_id: string;
  author_id: string;
  body: string;
  sent_at: number;
  position: number;
  status: LocalMessage['status'];
}

const toMessage = (row: MessageRow): LocalMessage => ({
  id: row.id,
  channelId: row.channel_id,
  authorId: row.author_id,
  body: row.body,
  sentAt: row.sent_at,
  position: row.position,
  status: row.status,
});

type MessageOp = Extract<Operation, { kind: 'message.create' }>;

/**
 * One person's copy of the workspace, on their own disk. Every change is written
 * here first, together with the operation that will tell the server about it.
 */
export class LocalStore {
  private readonly db: DatabaseSync;
  private readonly statements = new Map<string, StatementSync>();

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 2000;
    `);
    this.migrate();
  }

  close(): void {
    this.statements.clear();
    this.db.close();
  }

  getMeta(key: string): string | undefined {
    return this.get<{ value: string }>('SELECT value FROM meta WHERE key = ?', key)?.value;
  }

  setMeta(key: string, value: string): void {
    this.run(
      'INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      key,
      value,
    );
  }

  get cursor(): number {
    return Number(this.getMeta('cursor') ?? 0);
  }

  saveDirectory(directory: Directory): void {
    this.setMeta('directory', JSON.stringify(directory));
  }

  directory(): Directory {
    const saved = this.getMeta('directory');
    return saved
      ? (JSON.parse(saved) as { users: User[]; channels: Channel[] })
      : { users: [], channels: [] };
  }

  /** Saves events and the place reached in the event log, as one step. */
  applyEvents(events: ServerEvent[]): Changes {
    const changes: Changes = { messages: [], tasks: [], suggestions: [] };
    const last = events.at(-1);
    if (!last) return changes;
    this.transaction(() => {
      for (const event of events) {
        if (event.kind === 'message') {
          changes.messages.push(this.confirmMessage(event.message, event.seq));
        } else if (event.kind === 'task') {
          changes.tasks.push(this.mergeTask(event.task));
        } else {
          this.saveSuggestion(event.suggestion);
          changes.suggestions.push(event.suggestion);
        }
      }
      this.setMeta('cursor', String(last.seq));
    });
    return changes;
  }

  addMessage(op: MessageOp, authorId: string): LocalMessage {
    return this.transaction(() => {
      const outboxPosition = this.enqueue(op, op.message.id);
      const { id, channelId, body, sentAt } = op.message;
      this.run(
        `INSERT INTO messages (id, channel_id, author_id, body, sent_at, position, status)
         VALUES (?, ?, ?, ?, ?, ?, 'pending')`,
        id,
        channelId,
        authorId,
        body,
        sentAt,
        UNSENT_BASE + outboxPosition,
      );
      return this.message(id)!;
    });
  }

  putTask(task: TaskRecord, op: Operation): TaskRecord {
    return this.transaction(() => {
      this.enqueue(op, null);
      return this.mergeTask(task);
    });
  }

  dismissSuggestion(suggestion: Suggestion, op: Operation): Suggestion {
    const dismissed: Suggestion = { ...suggestion, state: 'dismissed' };
    this.transaction(() => {
      this.enqueue(op, null);
      this.saveSuggestion(dismissed);
    });
    return dismissed;
  }

  acceptSuggestion(suggestion: Suggestion): Suggestion {
    const accepted: Suggestion = { ...suggestion, state: 'accepted' };
    this.saveSuggestion(accepted);
    return accepted;
  }

  nextOperations(limit: number): Operation[] {
    return this.all<{ op: string }>(
      'SELECT op FROM outbox WHERE held = 0 ORDER BY position LIMIT ?',
      limit,
    ).map((row) => JSON.parse(row.op) as Operation);
  }

  unsentCount(): number {
    return this.get<{ n: number }>('SELECT COUNT(*) AS n FROM outbox WHERE held = 0')!.n;
  }

  /** Clears confirmed operations. A refused message stays, so its text is never lost. */
  settle(results: OpResult[]): { failedMessages: LocalMessage[]; rejectedOther: number } {
    const failedMessages: LocalMessage[] = [];
    let rejectedOther = 0;
    this.transaction(() => {
      for (const { opId, ok } of results) {
        const row = this.get<{ message_id: string | null }>(
          'SELECT message_id FROM outbox WHERE op_id = ?',
          opId,
        );
        if (!row) continue;
        if (!ok && row.message_id) {
          this.run('UPDATE outbox SET held = 1 WHERE op_id = ?', opId);
          this.run("UPDATE messages SET status = 'failed' WHERE id = ?", row.message_id);
          failedMessages.push(this.message(row.message_id)!);
          continue;
        }
        if (!ok) rejectedOther += 1;
        this.run('DELETE FROM outbox WHERE op_id = ?', opId);
      }
    });
    return { failedMessages, rejectedOther };
  }

  retryMessage(id: string): LocalMessage | undefined {
    this.transaction(() => {
      this.run('UPDATE outbox SET held = 0 WHERE message_id = ?', id);
      this.run("UPDATE messages SET status = 'pending' WHERE id = ? AND status = 'failed'", id);
    });
    return this.message(id);
  }

  /** Removes a message that was refused. Messages that were sent can't be removed this way. */
  discardMessage(id: string): LocalMessage | undefined {
    const message = this.message(id);
    if (message?.status !== 'failed') return undefined;
    this.transaction(() => {
      this.run('DELETE FROM outbox WHERE message_id = ?', id);
      this.run('DELETE FROM messages WHERE id = ?', id);
    });
    return message;
  }

  message(id: string): LocalMessage | undefined {
    const row = this.get<MessageRow>('SELECT * FROM messages WHERE id = ?', id);
    return row && toMessage(row);
  }

  latestPage(channelId: string): MessagePage {
    return this.pageBefore(channelId, Number.MAX_SAFE_INTEGER);
  }

  pageBefore(channelId: string, position: number): MessagePage {
    const messages = this.readMessages(channelId, '<', position, PAGE_SIZE + 1);
    const hasOlder = messages.length > PAGE_SIZE;
    return { messages: hasOlder ? messages.slice(1) : messages, hasOlder, hasNewer: false };
  }

  pageAfter(channelId: string, position: number): MessagePage {
    const messages = this.readMessages(channelId, '>', position, PAGE_SIZE + 1);
    const hasNewer = messages.length > PAGE_SIZE;
    return { messages: messages.slice(0, PAGE_SIZE), hasOlder: false, hasNewer };
  }

  pageAround(channelId: string, messageId: string): MessagePage {
    const target = this.message(messageId);
    if (target?.channelId !== channelId) return this.latestPage(channelId);
    const older = this.pageBefore(channelId, target.position);
    const newer = this.pageAfter(channelId, target.position);
    return {
      messages: [...older.messages, target, ...newer.messages],
      hasOlder: older.hasOlder,
      hasNewer: newer.hasNewer,
    };
  }

  *conversation(channelId: string): Generator<LocalMessage> {
    let position = 0;
    let page: MessagePage;
    do {
      page = this.pageAfter(channelId, position);
      yield* page.messages;
      position = page.messages.at(-1)?.position ?? position;
    } while (page.hasNewer);
  }

  /** Newest first. Matches the beginning of words, so results appear while typing. */
  search(text: string): SearchHit[] {
    const words = text.match(/[\p{L}\p{N}]+/gu);
    if (!words) return [];
    const query = words.map((word) => `"${word}"*`).join(' ');
    return this.all<MessageRow & { excerpt: string }>(
      `SELECT m.*, snippet(messages_fts, 0, '${MARK}', '${MARK}', '…', 16) AS excerpt
       FROM messages_fts JOIN messages m ON m.row = messages_fts.rowid
       WHERE messages_fts MATCH ? ORDER BY messages_fts.rowid DESC LIMIT ?`,
      query,
      SEARCH_LIMIT,
    ).map((row) => ({ message: toMessage(row), parts: row.excerpt.split(MARK) }));
  }

  task(id: string): TaskRecord | undefined {
    const row = this.get<{ record: string }>('SELECT record FROM tasks WHERE id = ?', id);
    return row && (JSON.parse(row.record) as TaskRecord);
  }

  tasks(): TaskRecord[] {
    return this.all<{ record: string }>('SELECT record FROM tasks').map(
      (row) => JSON.parse(row.record) as TaskRecord,
    );
  }

  suggestion(id: string): Suggestion | undefined {
    const row = this.get<{ record: string }>('SELECT record FROM suggestions WHERE id = ?', id);
    return row && (JSON.parse(row.record) as Suggestion);
  }

  openSuggestions(): Suggestion[] {
    return this.all<{ record: string }>("SELECT record FROM suggestions WHERE state = 'open'").map(
      (row) => JSON.parse(row.record) as Suggestion,
    );
  }

  markRead(channelId: string): void {
    this.run(
      `INSERT INTO reads (channel_id, position)
       SELECT ?1, COALESCE(MAX(position), 0) FROM messages WHERE channel_id = ?1 AND status = 'sent'
       ON CONFLICT (channel_id) DO UPDATE SET position = excluded.position`,
      channelId,
    );
  }

  /** Counts stop at 100: the interface shows "99+" and long histories stay fast. */
  unreadCounts(me: string): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const { id } of this.directory().channels) {
      counts[id] = this.get<{ n: number }>(
        `SELECT COUNT(*) AS n FROM (
           SELECT 1 FROM messages
           WHERE channel_id = ?1 AND author_id <> ?2 AND status = 'sent'
             AND position > COALESCE((SELECT position FROM reads WHERE channel_id = ?1), 0)
           LIMIT ${MAX_UNREAD}
         )`,
        id,
        me,
      )!.n;
    }
    return counts;
  }

  private confirmMessage(
    message: Extract<ServerEvent, { kind: 'message' }>['message'],
    seq: number,
  ): LocalMessage {
    this.run(
      `INSERT INTO messages (id, channel_id, author_id, body, sent_at, position, status)
       VALUES (?, ?, ?, ?, ?, ?, 'sent')
       ON CONFLICT (id) DO UPDATE SET
         position = excluded.position, sent_at = excluded.sent_at, status = 'sent'`,
      message.id,
      message.channelId,
      message.authorId,
      message.body,
      message.sentAt,
      seq,
    );
    return { ...message, position: seq, status: 'sent' };
  }

  private mergeTask(incoming: TaskRecord): TaskRecord {
    const current = this.task(incoming.id);
    const task = current
      ? { ...incoming, fields: mergeRegisters(current.fields, incoming.fields) }
      : incoming;
    this.run(
      'INSERT INTO tasks (id, record) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET record = excluded.record',
      task.id,
      JSON.stringify(task),
    );
    return task;
  }

  private saveSuggestion(suggestion: Suggestion): void {
    this.run(
      `INSERT INTO suggestions (id, state, record) VALUES (?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET state = excluded.state, record = excluded.record`,
      suggestion.id,
      suggestion.state,
      JSON.stringify(suggestion),
    );
  }

  private enqueue(op: Operation, messageId: string | null): number {
    this.run(
      'INSERT INTO outbox (op_id, message_id, op) VALUES (?, ?, ?)',
      op.opId,
      messageId,
      JSON.stringify(op),
    );
    return this.get<{ position: number }>('SELECT position FROM outbox WHERE op_id = ?', op.opId)!
      .position;
  }

  private readMessages(
    channelId: string,
    side: '<' | '>',
    position: number,
    limit: number,
  ): LocalMessage[] {
    const order = side === '<' ? 'DESC' : 'ASC';
    const messages = this.all<MessageRow>(
      `SELECT * FROM messages WHERE channel_id = ? AND position ${side} ?
       ORDER BY position ${order} LIMIT ?`,
      channelId,
      position,
      limit,
    ).map(toMessage);
    return side === '<' ? messages.reverse() : messages;
  }

  private migrate(): void {
    const { user_version: version } = this.db.prepare('PRAGMA user_version').get() as {
      user_version: number;
    };
    MIGRATIONS.slice(version).forEach((sql, index) => {
      this.transaction(() => {
        this.db.exec(sql);
        this.db.exec(`PRAGMA user_version = ${version + index + 1}`);
      });
    });
  }

  private transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private prepare(sql: string): StatementSync {
    let statement = this.statements.get(sql);
    if (!statement) {
      statement = this.db.prepare(sql);
      this.statements.set(sql, statement);
    }
    return statement;
  }

  private run(sql: string, ...params: SQLInputValue[]): void {
    this.prepare(sql).run(...params);
  }

  private get<T>(sql: string, ...params: SQLInputValue[]): T | undefined {
    return this.prepare(sql).get(...params) as T | undefined;
  }

  private all<T>(sql: string, ...params: SQLInputValue[]): T[] {
    return this.prepare(sql).all(...params) as T[];
  }
}
