/**
 * The contract between the desktop app and the server. Both sides validate
 * everything they receive against these schemas.
 */
import { z } from 'zod';
import { HLC_PATTERN } from './hlc.js';

export const PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_LENGTH = 4000;
export const MAX_TITLE_LENGTH = 200;
export const MAX_OPS_PER_PUSH = 50;

export const CloseCode = {
  unauthorized: 4401,
  unsupportedVersion: 4426,
  rateLimited: 4429,
} as const;

const id = z.uuid();
const hlc = z.string().regex(HLC_PATTERN);
const epochMs = z.number().int().nonnegative();

function isRealDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export const dueDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isRealDate, 'Not a calendar date');

export const messageBodySchema = z.string().trim().min(1).max(MAX_MESSAGE_LENGTH);
export const taskTitleSchema = z.string().trim().min(1).max(MAX_TITLE_LENGTH);
export const taskStatusSchema = z.enum(['open', 'done']);

export const userSchema = z.object({ id, username: z.string(), displayName: z.string() });
export const channelSchema = z.object({
  id,
  name: z.string(),
  topic: z.string(),
  memberIds: z.array(id),
});

export const messageSchema = z.object({
  id,
  channelId: id,
  authorId: id,
  body: messageBodySchema,
  sentAt: epochMs,
});

export const taskValuesSchema = z.object({
  title: taskTitleSchema,
  assigneeId: id.nullable(),
  dueDate: dueDateSchema.nullable(),
  status: taskStatusSchema,
  deleted: z.boolean(),
});

const register = <T extends z.ZodType>(value: T) => z.object({ value, at: hlc });

export const taskRegistersSchema = z.object({
  title: register(taskValuesSchema.shape.title),
  assigneeId: register(taskValuesSchema.shape.assigneeId),
  dueDate: register(taskValuesSchema.shape.dueDate),
  status: register(taskValuesSchema.shape.status),
  deleted: register(taskValuesSchema.shape.deleted),
});

export const taskSchema = z.object({
  id,
  channelId: id,
  sourceMessageId: id.nullable(),
  createdBy: id,
  createdAt: epochMs,
  fields: taskRegistersSchema,
});

export const suggestionSchema = z.object({
  /** Doubles as the task id, so two people accepting at once create one task. */
  id,
  channelId: id,
  messageId: id,
  title: taskTitleSchema,
  assigneeId: id.nullable(),
  dueDate: dueDateSchema.nullable(),
  state: z.enum(['open', 'accepted', 'dismissed']),
});

export const operationSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('message.create'),
    opId: id,
    message: messageSchema.omit({ authorId: true }).extend({
      /** Minutes east of UTC where the message was written; "Friday" depends on it. */
      utcOffsetMinutes: z.number().int().min(-840).max(840),
    }),
  }),
  z.object({
    kind: z.literal('task.put'),
    opId: id,
    task: taskSchema.omit({ createdBy: true }),
  }),
  z.object({ kind: z.literal('suggestion.dismiss'), opId: id, suggestionId: id }),
]);

const seq = z.number().int().positive();
export const serverEventSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('message'), seq, message: messageSchema }),
  z.object({ kind: z.literal('task'), seq, task: taskSchema }),
  z.object({ kind: z.literal('suggestion'), seq, suggestion: suggestionSchema }),
]);

export const opResultSchema = z.object({
  opId: id,
  ok: z.boolean(),
  error: z.enum(['forbidden', 'conflict', 'clock_skew']).optional(),
});

export const clientFrameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    version: z.number().int(),
    token: z.string().min(1).max(200),
    cursor: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('push'),
    ops: z.array(operationSchema).min(1).max(MAX_OPS_PER_PUSH),
  }),
  z.object({ type: z.literal('typing'), channelId: id }),
]);

export const serverFrameSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('welcome'),
    serverTime: epochMs,
    user: userSchema,
    users: z.array(userSchema),
    channels: z.array(channelSchema),
    onlineUserIds: z.array(id),
  }),
  z.object({
    type: z.literal('events'),
    events: z.array(serverEventSchema),
    upToDate: z.boolean(),
  }),
  z.object({ type: z.literal('ack'), results: z.array(opResultSchema) }),
  z.object({ type: z.literal('presence'), onlineUserIds: z.array(id) }),
  z.object({ type: z.literal('typing'), channelId: id, userId: id }),
]);

export const loginRequestSchema = z.object({
  username: z.string().trim().toLowerCase().min(1).max(64),
  password: z.string().min(1).max(200),
});
export const loginResponseSchema = z.object({ token: z.string(), user: userSchema });

export const serverInfoSchema = z.object({
  name: z.literal('sambung'),
  version: z.number().int(),
  /** Present only when the server runs with sample data. */
  demo: z
    .object({
      password: z.string(),
      accounts: z.array(userSchema.pick({ username: true, displayName: true })),
    })
    .nullable(),
});

export type User = z.infer<typeof userSchema>;
export type Channel = z.infer<typeof channelSchema>;
export type ChatMessage = z.infer<typeof messageSchema>;
export type TaskValues = z.infer<typeof taskValuesSchema>;
export type TaskRegisters = z.infer<typeof taskRegistersSchema>;
export type TaskRecord = z.infer<typeof taskSchema>;
export type Suggestion = z.infer<typeof suggestionSchema>;
export type Operation = z.infer<typeof operationSchema>;
export type OpResult = z.infer<typeof opResultSchema>;
export type ServerEvent = z.infer<typeof serverEventSchema>;
export type ClientFrame = z.infer<typeof clientFrameSchema>;
export type ServerFrame = z.infer<typeof serverFrameSchema>;
export type LoginRequest = z.infer<typeof loginRequestSchema>;
export type ServerInfo = z.infer<typeof serverInfoSchema>;
