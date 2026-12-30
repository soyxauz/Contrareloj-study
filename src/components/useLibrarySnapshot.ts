import { useMemo, useSyncExternalStore } from 'react';
import type { StudyKit } from '../types';
import { authService } from '../services/authService';
import { getGlobalRealStats } from '../services/statsService';

export const progressEvents = ['thea_session_saved', 'thea_flashcard_saved', 'thea_progress_synced'];

// Una instantánea estable por usuario y vista. Varias notificaciones del mismo
// guardado invalidan la lectura una sola vez, incluso con StrictMode.
function createSnapshot<T>(read: () => T, events: readonly string[]) {
  let snapshot: { value: T } | undefined;
  const listeners = new Set<() => void>();
  const refresh = () => {
    if (!snapshot) return;
    snapshot = undefined;
    for (const listener of listeners) listener();
  };
  let pending = false;
  const onChange = () => {
    if (pending) return;
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (listeners.size) refresh();
    });
  };
  const subscribe = (notify: () => void) => {
    listeners.add(notify);
    if (listeners.size === 1) {
      for (const event of events) window.addEventListener(event, onChange);
    }
    return () => {
      listeners.delete(notify);
      if (!listeners.size) {
        for (const event of events) window.removeEventListener(event, onChange);
      }
    };
  };
  const getSnapshot = () => (snapshot ??= { value: read() }).value;
  return { subscribe, getSnapshot, refresh };
}

export function useLibrarySnapshot<T>(read: () => T, events: readonly string[]) {
  const store = useMemo(() => createSnapshot(read, events), [read, events]);
  const value = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return [value, store.refresh] as const;
}

export function useLibraryProgress(kits: StudyKit[], userId: string | null, activeKitId?: string) {
  const read = useMemo(() => () => ({
    globalStats: getGlobalRealStats(kits, userId),
    session: activeKitId ? authService.getSmartStudySession(userId, activeKitId) : null,
    revealedIds: activeKitId ? authService.getRevealedQuestionIds(userId, activeKitId) : [],
  }), [kits, userId, activeKitId]);
  return useLibrarySnapshot(read, progressEvents);
}
