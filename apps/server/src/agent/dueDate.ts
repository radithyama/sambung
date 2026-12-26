const DAY_MS = 24 * 60 * 60 * 1000;

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
  minggu: 0,
  senin: 1,
  selasa: 2,
  rabu: 3,
  kamis: 4,
  jumat: 5,
  "jum'at": 5,
  sabtu: 6,
};
const RELATIVE: Record<string, number> = {
  today: 0,
  tonight: 0,
  'hari ini': 0,
  'nanti malam': 0,
  'nanti sore': 0,
  tomorrow: 1,
  besok: 1,
  lusa: 2,
  'next week': 7,
  'minggu depan': 7,
};

const LEAD = '(?:\\b(?:by|before|on|until|this|next|paling lambat|sebelum|pada|hari|sampai) )*';
// Longer names first, so "minggu depan" (next week) is not read as "minggu" (Sunday).
const NAMES = [...Object.keys(RELATIVE), ...Object.keys(WEEKDAYS)].sort(
  (a, b) => b.length - a.length,
);
const NAMED = new RegExp(
  `${LEAD}\\b(?<name>${NAMES.join('|')})\\b(?: (?:ini|morning|afternoon|evening|pagi|siang|sore|malam))?`,
  'i',
);
const IN_DAYS = /\b(?:in|within|dalam) (?<days>\d{1,2}) (?:days?|hari)\b/i;
const ISO = new RegExp(`${LEAD}\\b(?<iso>\\d{4}-\\d{2}-\\d{2})\\b`, 'i');

export interface DueDate {
  /** YYYY-MM-DD */
  date: string;
  /** The words that expressed it. */
  text: string;
}

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

/** Reads a deadline in English or Indonesian, relative to the writer's own date. */
export function findDueDate(text: string, today: string): DueDate | null {
  const iso = ISO.exec(text);
  if (iso && !Number.isNaN(Date.parse(iso.groups!['iso']!))) {
    return { date: iso.groups!['iso']!, text: iso[0] };
  }
  const inDays = IN_DAYS.exec(text);
  if (inDays) return { date: addDays(today, Number(inDays.groups!['days'])), text: inDays[0] };

  const named = NAMED.exec(text);
  if (!named) return null;
  const name = named.groups!['name']!.toLowerCase();
  const relative = RELATIVE[name];
  if (relative !== undefined) return { date: addDays(today, relative), text: named[0] };

  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  // A weekday means its next occurrence; naming today's weekday means a week from now.
  const ahead = (WEEKDAYS[name]! - weekday + 7) % 7 || 7;
  return { date: addDays(today, ahead), text: named[0] };
}
