import type { User } from '@sambung/shared';
import { EXAMPLES, type Example } from './examples.js';
import type { ExtractedTask, TaskExtractor } from './types.js';

export const EVAL_MEMBERS: User[] = ['Sari Wulandari', 'Budi Santoso', 'Maya Chen'].map(
  (displayName, index) => ({
    id: `00000000-0000-4000-8000-00000000000${index + 1}`,
    username: displayName.split(' ')[0]!.toLowerCase(),
    displayName,
  }),
);
const AUTHOR = EVAL_MEMBERS[1]!;
const MONDAY = '2027-01-04';

export interface Evaluation {
  precision: number;
  recall: number;
  /** Of the tasks found, how many had the right person and date. */
  detailAccuracy: number;
  mistakes: { text: string; problem: string }[];
}

export async function evaluate(extractor: TaskExtractor): Promise<Evaluation> {
  let found = 0;
  let correct = 0;
  let detailsRight = 0;
  const mistakes: Evaluation['mistakes'] = [];

  for (const example of EXAMPLES) {
    const result = await extractor.extract({
      message: {
        id: crypto.randomUUID(),
        channelId: crypto.randomUUID(),
        authorId: AUTHOR.id,
        body: example.text,
        sentAt: Date.parse(MONDAY),
      },
      context: [],
      members: EVAL_MEMBERS,
      localDate: MONDAY,
    });
    if (result) found += 1;
    if (result && example.expected) correct += 1;
    const problem = compare(example, result);
    if (problem) mistakes.push({ text: example.text, problem });
    else if (result) detailsRight += 1;
  }

  const actual = EXAMPLES.filter((example) => example.expected).length;
  return {
    precision: correct / (found || 1),
    recall: correct / actual,
    detailAccuracy: detailsRight / (correct || 1),
    mistakes,
  };
}

function compare({ expected }: Example, result: ExtractedTask | null): string | null {
  if (!expected) return result ? `suggested "${result.title}" for ordinary chat` : null;
  if (!result) return 'missed';
  const assignee = EVAL_MEMBERS.find(({ id }) => id === result.assigneeId)?.username ?? null;
  if (assignee !== expected.assignee) return `assigned to ${assignee ?? 'nobody'}`;
  if (result.dueDate !== expected.dueDate) return `due ${result.dueDate ?? 'never'}`;
  return null;
}
