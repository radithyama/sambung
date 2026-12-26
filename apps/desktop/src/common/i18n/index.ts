import { en, type MessageKey } from './en.js';
import { id } from './id.js';

export type Language = 'en' | 'id';
export type { MessageKey };
/** Texts that exist as both `name_one` and `name_other`. */
export type PluralKey = MessageKey extends infer K
  ? K extends `${infer Base}_other`
    ? Base
    : never
  : never;
export type Params = Record<string, string | number>;

const catalogs: Record<Language, Record<MessageKey, string>> = { en, id };

export function translate(language: Language, key: MessageKey, params: Params = {}): string {
  return catalogs[language][key].replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    String(params[name] ?? placeholder),
  );
}

export function translatePlural(
  language: Language,
  key: PluralKey,
  count: number,
  params: Params = {},
): string {
  const form = new Intl.PluralRules(language).select(count) === 'one' ? 'one' : 'other';
  return translate(language, `${key}_${form}`, { count, ...params });
}

export function resolveLanguage(setting: Language | 'system', systemLocale: string): Language {
  if (setting !== 'system') return setting;
  return /^(id|in)\b/i.test(systemLocale) ? 'id' : 'en';
}
