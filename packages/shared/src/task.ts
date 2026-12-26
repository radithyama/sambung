import type { HlcTimestamp } from './hlc.js';
import type { TaskRecord, TaskRegisters, TaskValues } from './protocol.js';

/** One last-writer-wins register: a value and the moment it was written. */
export interface Register<T> {
  value: T;
  at: HlcTimestamp;
}

export function mergeRegister<T>(a: Register<T>, b: Register<T>): Register<T> {
  if (a.at !== b.at) return a.at > b.at ? a : b;
  // Clocks never issue the same timestamp twice. If a faulty client does, every
  // replica must still pick the same winner, so fall back to comparing values.
  return JSON.stringify(a.value) >= JSON.stringify(b.value) ? a : b;
}

/**
 * Merges two versions of a task, field by field. The operation is commutative,
 * associative and idempotent, so replicas converge in whatever order edits land.
 */
export function mergeRegisters(a: TaskRegisters, b: TaskRegisters): TaskRegisters {
  return {
    title: mergeRegister(a.title, b.title),
    assigneeId: mergeRegister(a.assigneeId, b.assigneeId),
    dueDate: mergeRegister(a.dueDate, b.dueDate),
    status: mergeRegister(a.status, b.status),
    deleted: mergeRegister(a.deleted, b.deleted),
  };
}

export function createRegisters(values: TaskValues, at: HlcTimestamp): TaskRegisters {
  return {
    title: { value: values.title, at },
    assigneeId: { value: values.assigneeId, at },
    dueDate: { value: values.dueDate, at },
    status: { value: values.status, at },
    deleted: { value: values.deleted, at },
  };
}

/** Stamps only the fields that actually changed, so untouched fields can't win a merge. */
export function editRegisters(
  current: TaskRegisters,
  patch: Partial<TaskValues>,
  at: HlcTimestamp,
): TaskRegisters {
  const next = { ...current } as Record<keyof TaskValues, Register<unknown>>;
  for (const key of Object.keys(patch) as (keyof TaskValues)[]) {
    const value = patch[key];
    if (value !== undefined && value !== current[key].value) next[key] = { value, at };
  }
  return next as TaskRegisters;
}

export function taskValues(task: Pick<TaskRecord, 'fields'>): TaskValues {
  const { title, assigneeId, dueDate, status, deleted } = task.fields;
  return {
    title: title.value,
    assigneeId: assigneeId.value,
    dueDate: dueDate.value,
    status: status.value,
    deleted: deleted.value,
  };
}

export function latestTimestamp(fields: TaskRegisters): HlcTimestamp {
  return Object.values(fields)
    .map((register) => register.at)
    .reduce((latest, at) => (at > latest ? at : latest));
}
