import { MAX_TITLE_LENGTH, type User } from '@sambung/shared';
import { findDueDate } from './dueDate.js';
import type { ExtractedTask, ExtractionInput, TaskExtractor } from './types.js';

/** English and Indonesian verbs that describe work someone can finish. */
const ACTION =
  '(?:send|finish|complete|review|fix|write|update|prepare|call|email|book|share|upload|test|deploy|check|schedule|draft|create|add|remove|order|submit|publish|translate|investigate|confirm|collect|print|pay|design|record|invite|contact|' +
  'kirim(?:kan)?|selesaikan|perbaiki|tulis|perbarui|siapkan|telepon|hubungi|pesan(?:kan)?|bagikan|unggah|tes|cek|jadwalkan|buat(?:kan)?|tambahkan|hapus|ajukan|terbitkan|terjemahkan|konfirmasi|kumpulkan|cetak|bayar|rekam|undang|rapikan)';

const COMMITMENT = new RegExp(
  `(?:\\b(?:i['’]ll|i will|i can|i['’]m going to|let me)|\\b(?:saya|aku|gue)(?: (?:akan|bakal|bisa))?|\\bbiar (?:saya|aku))(?: also| then| just| yang)? (?<task>${ACTION}\\b.*)`,
  'i',
);
const REQUEST = new RegExp(
  `(?:\\b(?:please|can you|could you|would you|tolong|mohon|minta|bisa)\\b)(?: please| tolong| bantu)? (?<task>${ACTION}\\b.*)`,
  'i',
);
const NOT_A_TASK =
  /\b(?:won['’]t|don['’]t|do not|can['’]t|cannot|never|already|tidak|nggak|jangan|sudah|udah)\b|^(?:if|kalau)\b/i;

/**
 * Finds clearly worded tasks without calling an AI model. It keeps the app useful
 * offline and in demos, and prefers missing a task over suggesting a wrong one.
 */
export class RuleExtractor implements TaskExtractor {
  readonly name = 'rules';

  extract({ message, members, localDate }: ExtractionInput): Promise<ExtractedTask | null> {
    for (const sentence of message.body.split(/(?<=[.!?])\s+|\n+/)) {
      const task = this.fromSentence(sentence, message.authorId, members, localDate);
      if (task) return Promise.resolve(task);
    }
    return Promise.resolve(null);
  }

  private fromSentence(
    sentence: string,
    authorId: string,
    members: User[],
    localDate: string,
  ): ExtractedTask | null {
    if (NOT_A_TASK.test(sentence)) return null;
    const commitment = COMMITMENT.exec(sentence);
    const match = commitment ?? REQUEST.exec(sentence);
    const phrase = match?.groups?.['task'];
    if (!phrase) return null;

    const due = findDueDate(phrase, localDate);
    const title = toTitle(due ? phrase.replace(due.text, ' ') : phrase);
    if (!title.includes(' ')) return null;
    return {
      title,
      assigneeId: commitment ? authorId : mentioned(sentence, members),
      dueDate: due?.date ?? findDueDate(sentence, localDate)?.date ?? null,
      confidence: due ? 0.9 : 0.75,
    };
  }
}

function mentioned(sentence: string, members: User[]): string | null {
  const words = new Set(sentence.toLowerCase().match(/\p{L}+/gu));
  const matches = members.filter(
    (user) =>
      words.has(user.username.toLowerCase()) ||
      words.has(user.displayName.split(' ')[0]!.toLowerCase()),
  );
  return matches.length === 1 ? matches[0]!.id : null;
}

function toTitle(phrase: string): string {
  const text = phrase
    .replace(/\s+/g, ' ')
    .replace(/[\s,;:.!?]+$/, '')
    .replace(/,? (?:please|ya|dong|thanks|thank you|makasih)$/i, '')
    .trim();
  return (text.charAt(0).toUpperCase() + text.slice(1)).slice(0, MAX_TITLE_LENGTH);
}
