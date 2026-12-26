import type { Language } from '../../common/i18n/index.js';

/** The person's own calendar date as YYYY-MM-DD, which toISOString would give in UTC. */
export function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function daysFromToday(date: string, today = new Date()): number {
  const utc = (value: string) => Date.parse(`${value}T00:00:00Z`);
  return Math.round((utc(date) - utc(localDate(today))) / 86_400_000);
}

export const formatTime = (epochMs: number, language: Language) =>
  new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' }).format(epochMs);

export function formatDate(date: string, language: Language): string {
  const value = new Date(`${date}T00:00:00`);
  const sameYear = value.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(language, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(!sameYear && { year: 'numeric' }),
  }).format(value);
}

export function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return [words[0], words.length > 1 ? words.at(-1) : undefined]
    .map((word) => (word ? [...word][0]! : ''))
    .join('')
    .toUpperCase();
}

const LINK = /(https?:\/\/[^\s<>"]+[^\s<>"'.,;:!?)\]])/gi;

/** Splits text so that every second part is a web address. */
export const splitLinks = (text: string) => text.split(LINK);
