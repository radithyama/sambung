import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  translate,
  translatePlural,
  type MessageKey,
  type Params,
  type PluralKey,
} from '../../common/i18n/index.js';
import { newTaskDraft, openChannel, openDialog, setTasksOpen, useStore } from './store.js';

export function useText() {
  const language = useStore((state) => state.language);
  return useMemo(
    () => ({
      language,
      t: (key: MessageKey, params?: Params) => translate(language, key, params),
      plural: (key: PluralKey, count: number, params?: Params) =>
        translatePlural(language, key, count, params),
    }),
    [language],
  );
}

export function useMediaQuery(query: string): boolean {
  const media = useMemo(() => window.matchMedia(query), [query]);
  return useSyncExternalStore(
    (onChange) => {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    },
    () => media.matches,
  );
}

/** The name of the modifier key as printed on this computer's keyboard. */
export function useCtrlKey(): string {
  return useStore((state) => (state.app?.platform === 'darwin' ? '⌘' : 'Ctrl'));
}

export function useShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const { workspace, channelId, dialog, tasksOpen } = useStore.getState();
      if (!workspace || !channelId) return;
      const actions: Record<string, () => void> = {
        k: () => openDialog({ type: 'search' }),
        ',': () => openDialog({ type: 'settings' }),
        j: () => setTasksOpen(!tasksOpen),
        n: () => openDialog({ type: 'task', draft: newTaskDraft(channelId) }),
      };
      const channel = workspace.channels[Number(event.key) - 1];
      if (channel) actions[event.key] = () => void openChannel(channel.id);
      const action = actions[event.key.toLowerCase()];
      if (!action) return;
      event.preventDefault();
      // A form that is open might hold unsaved text.
      if (!dialog) action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
