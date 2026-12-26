import { z } from 'zod';

export const TEXT_SCALES = [1, 1.15, 1.3, 1.5] as const;

/** Has no defaults of its own: they would sneak into partial updates and undo other choices. */
export const settingsSchema = z.object({
  language: z.enum(['system', 'en', 'id']),
  theme: z.enum(['system', 'light', 'dark']),
  textScale: z.union(TEXT_SCALES.map((scale) => z.literal(scale))),
  sendWithEnter: z.boolean(),
  notifications: z.boolean(),
  /** Off hides message text in notifications, for shared or projected screens. */
  notificationPreview: z.boolean(),
  /** Keep receiving messages in the tray after the window is closed. */
  keepRunning: z.boolean(),
  workOffline: z.boolean(),
});

export type Settings = z.infer<typeof settingsSchema>;

export const DEFAULT_SETTINGS: Settings = {
  language: 'system',
  theme: 'system',
  textScale: 1,
  sendWithEnter: true,
  notifications: true,
  notificationPreview: true,
  keepRunning: false,
  workOffline: false,
};

/** Reads saved settings. Ones added in a newer version start at their default. */
export function parseSettings(saved: unknown): Settings {
  const known = typeof saved === 'object' ? saved : {};
  return settingsSchema.safeParse({ ...DEFAULT_SETTINGS, ...known }).data ?? DEFAULT_SETTINGS;
}
