import type { ChatMessage, User } from '@sambung/shared';

export interface ExtractionInput {
  /** The message to judge. */
  message: ChatMessage;
  /** What was said just before it, oldest first. */
  context: ChatMessage[];
  members: User[];
  /** The date where the message was written, as YYYY-MM-DD. */
  localDate: string;
}

export interface ExtractedTask {
  title: string;
  assigneeId: string | null;
  dueDate: string | null;
  confidence: number;
}

export interface TaskExtractor {
  readonly name: string;
  extract(input: ExtractionInput): Promise<ExtractedTask | null>;
}
