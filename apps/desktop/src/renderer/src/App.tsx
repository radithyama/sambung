import { useEffect } from 'react';
import { Announcer, Toasts, UpdateBanner } from './components/Feedback.js';
import { Conversation } from './components/Conversation.js';
import { LoginScreen } from './components/LoginScreen.js';
import { SearchDialog } from './components/SearchDialog.js';
import { SettingsDialog } from './components/SettingsDialog.js';
import { Sidebar } from './components/Sidebar.js';
import { SignOutDialog } from './components/SignOutDialog.js';
import { TaskDialog } from './components/TaskDialog.js';
import { TasksPanel } from './components/TasksPanel.js';
import { useMediaQuery, useShortcuts, useText } from './hooks.js';
import { setMenuOpen, setTasksOpen, useStore } from './store.js';

export function App() {
  const ready = useStore((state) => state.app !== null);
  const signedIn = useStore((state) => state.workspace !== null);
  const { language } = useText();
  useShortcuts();
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  if (!ready) return null;
  return (
    <>
      <UpdateBanner />
      {signedIn ? <Shell /> : <LoginScreen />}
      <Toasts />
    </>
  );
}

function Shell() {
  const { t } = useText();
  const menuOpen = useStore((state) => state.menuOpen);
  const tasksOpen = useStore((state) => state.tasksOpen);
  const dialog = useStore((state) => state.dialog);
  const menuIsDrawer = useMediaQuery('(max-width: 759px)');
  const tasksAreDrawer = useMediaQuery('(max-width: 1039px)');
  const drawer = menuIsDrawer && menuOpen ? 'menu' : tasksAreDrawer && tasksOpen ? 'tasks' : null;

  useEffect(() => {
    // In a narrow window the list would cover the conversation. It returns when there is room.
    setTasksOpen(!tasksAreDrawer);
  }, [tasksAreDrawer]);

  useEffect(() => {
    if (!drawer) return;
    const returnTo = document.activeElement;
    document.querySelector<HTMLElement>(`[data-drawer="${drawer}"] button`)?.focus();
    const close = () => (drawer === 'menu' ? setMenuOpen(false) : setTasksOpen(false));
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) close();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (returnTo instanceof HTMLElement) returnTo.focus();
    };
  }, [drawer]);

  return (
    <div className="shell">
      <a className="skip-link" href="#composer">
        {t('skipToMessage')}
      </a>
      {(!menuIsDrawer || menuOpen) && <Sidebar drawer={menuIsDrawer} inert={drawer === 'tasks'} />}
      <Conversation showMenuButton={menuIsDrawer} inert={drawer !== null} />
      {tasksOpen && <TasksPanel drawer={tasksAreDrawer} inert={drawer === 'menu'} />}
      {drawer && (
        <div
          className="scrim"
          aria-hidden="true"
          onClick={() => (drawer === 'menu' ? setMenuOpen(false) : setTasksOpen(false))}
        />
      )}
      {dialog?.type === 'search' && <SearchDialog />}
      {dialog?.type === 'settings' && <SettingsDialog />}
      {dialog?.type === 'signOut' && <SignOutDialog />}
      {dialog?.type === 'task' && <TaskDialog draft={dialog.draft} />}
      <Announcer />
    </div>
  );
}
