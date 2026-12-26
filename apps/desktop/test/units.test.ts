import { createRegisters, HybridClock, type TaskRecord } from '@sambung/shared';
import { describe, expect, it } from 'vitest';
import { inputSchemas } from '../src/common/api.js';
import { en } from '../src/common/i18n/en.js';
import { id } from '../src/common/i18n/id.js';
import { resolveLanguage, translatePlural } from '../src/common/i18n/index.js';
import { DEFAULT_SETTINGS, parseSettings } from '../src/common/settings.js';
import { linkFromArguments, messageIdFromLink, messageLink } from '../src/main/deepLink.js';
import { tasksToCsv } from '../src/main/exporter.js';
import { normalizeServerUrl } from '../src/main/serverApi.js';
import { daysFromToday, initials, splitLinks } from '../src/renderer/src/format.js';

const ID = '0b9f3f0e-6a55-4c8e-9d63-1f5f6f3b1a01';

describe('settings', () => {
  it('leaves other settings alone when one is changed', () => {
    expect(inputSchemas.updateSettings.parse({ theme: 'dark' })).toEqual({ theme: 'dark' });
  });

  it('fills in settings that an older version did not save', () => {
    expect(parseSettings({ theme: 'dark' })).toEqual({ ...DEFAULT_SETTINGS, theme: 'dark' });
  });

  it.each([undefined, null, 'broken', { theme: 'pink' }])('recovers from %j', (saved) => {
    expect(parseSettings(saved)).toEqual(DEFAULT_SETTINGS);
  });
});

describe('message links', () => {
  it('reads back the links it makes', () => {
    expect(messageIdFromLink(messageLink(ID))).toBe(ID);
  });

  it.each(['sambung://message/../../etc', 'sambung://settings', `https://message/${ID}`, ''])(
    'ignores %j',
    (link) => expect(messageIdFromLink(link)).toBeNull(),
  );

  it('finds a link among program arguments', () => {
    expect(linkFromArguments(['Sambung.exe', '--profile=a', messageLink(ID)])).toBe(
      messageLink(ID),
    );
  });
});

describe('server addresses', () => {
  it.each([
    ['chat.example.com', 'https://chat.example.com'],
    [' https://chat.example.com/path ', 'https://chat.example.com'],
    ['http://localhost:8787', 'http://localhost:8787'],
    ['http://chat.example.com', null],
    ['http://localhost.example.com', null],
    ['file:///etc/passwd', null],
    ['', null],
  ])('turns %j into %j', (input, expected) => {
    expect(normalizeServerUrl(input)).toBe(expected);
  });
});

describe('spreadsheet export', () => {
  const task = (title: string): TaskRecord => ({
    id: ID,
    channelId: ID,
    sourceMessageId: null,
    createdBy: ID,
    createdAt: 0,
    fields: createRegisters(
      { title, assigneeId: null, dueDate: null, status: 'open', deleted: false },
      new HybridClock(ID, () => 1).tick(),
    ),
  });

  it('keeps spreadsheets from running a task title as a formula', () => {
    const csv = tasksToCsv(
      [task('=HYPERLINK("https://example.com")')],
      { users: [], channels: [] },
      'en',
    );
    expect(csv).toContain(`"'=HYPERLINK(""https://example.com"")"`);
  });
});

describe('translations', () => {
  it('use the same placeholders in both languages', () => {
    const placeholders = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(id[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('pick the right language and plural', () => {
    expect(resolveLanguage('system', 'id-ID')).toBe('id');
    expect(resolveLanguage('system', 'fr-FR')).toBe('en');
    expect(resolveLanguage('en', 'id-ID')).toBe('en');
    expect(translatePlural('en', 'unread', 1)).toBe('1 unread message');
    expect(translatePlural('en', 'unread', 2)).toBe('2 unread messages');
  });
});

describe('formatting', () => {
  it('counts calendar days, not periods of 24 hours', () => {
    const lateEvening = new Date(2027, 0, 4, 23, 50);
    expect(daysFromToday('2027-01-05', lateEvening)).toBe(1);
    expect(daysFromToday('2027-01-04', lateEvening)).toBe(0);
  });

  it('finds web links without the punctuation after them', () => {
    expect(splitLinks('See https://example.com/a. Thanks')).toEqual([
      'See ',
      'https://example.com/a',
      '. Thanks',
    ]);
  });

  it('makes initials from any name', () => {
    expect([initials('Sari Wulandari'), initials('Budi'), initials('')]).toEqual(['SW', 'B', '']);
  });
});
