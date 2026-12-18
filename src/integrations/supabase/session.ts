import NetInfo from '@react-native-community/netinfo';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { loadCachedAuthWorker, persistAuthWorker } from '@/store/offlineCache';
import { useAppStore } from '@/store/useAppStore';
import { Worker } from '@/types';

import {
  fetchCurrentWorker,
  fetchCurrentWorkerStatus,
  getSession,
  onAuthChange,
} from './auth';
import { isSupabaseConfigured } from './config';

/**
 * Whether this page load came from a Supabase password-recovery link. Captured
 * at module load — before expo-router's initial navigation can rewrite the URL
 * and strip the auth fragment. The PASSWORD_RECOVERY event alone is not enough:
 * it never fires when the hash was consumed/stripped before the listener is in
 * place (e.g. a persisted session restores first), which silently dropped users
 * on their home page instead of the reset screen.
 */
const launchedFromRecoveryLink =
  Platform.OS === 'web' &&
  typeof window !== 'undefined' &&
  (window.location.hash.includes('type=recovery') ||
    window.location.search.includes('type=recovery') ||
    // A reload mid-reset loses the hash; the store mirrors the pending flag
    // here (see setPasswordRecovery) so the reset screen survives it.
    window.sessionStorage?.getItem('wh-password-recovery') === '1');

/**
 * Syncs the Supabase auth session into the store. When signed in, the resolved
 * worker becomes the base identity AND the store is hydrated with live Supabase
 * data; when signed out, every collection is emptied so the app sits at the
 * login gate. Mount once at the app root.
 *
 * Marks `authResolved` once the first lookup completes so the layouts can wait
 * before deciding whether to show the app or the login screen.
 */
export function useSupabaseSession(): void {
  const setAuthWorker = useAppStore((s) => s.setAuthWorker);
  const setAuthResolved = useAppStore((s) => s.setAuthResolved);
  const setPasswordRecovery = useAppStore((s) => s.setPasswordRecovery);
  const loadBackendData = useAppStore((s) => s.loadBackendData);
  const clearData = useAppStore((s) => s.clearData);

  useEffect(() => {
    // No backend configured: nothing to resolve, but unblock the gate so local
    // dev mode is still reachable from the login screen.
    if (!isSupabaseConfigured()) {
      setAuthResolved(true);
      return;
    }
    let active = true;

    // Route to the reset screen even if the PASSWORD_RECOVERY event never
    // reaches the listener below (see launchedFromRecoveryLink).
    if (launchedFromRecoveryLink) setPasswordRecovery(true);

    const apply = async (worker: Worker | null) => {
      if (!active) return;
      setAuthWorker(worker);
      if (worker) {
        // Remember the identity so a cold OFFLINE launch can still resolve it.
        persistAuthWorker(worker);
        try {
          await loadBackendData();
        } catch (e) {
          // Tables/migration may not be in place yet — keep the app usable.
          console.warn('Supabase hydrate failed; no data loaded.', e);
        }
      } else if (!useAppStore.getState().devMode) {
        // Empty everything on a real signed-out session — but never clobber a
        // locally-entered dev session (which has no Supabase session of its own).
        clearData();
      }
      setAuthResolved(true);
    };

    // Resolve any persisted session on launch. Offline, the workers-row fetch
    // fails — fall back to the cached identity for the stored session's user
    // so the app opens with cached data instead of bouncing to sign-in. When
    // the server ANSWERS that the row is gone (the worker was removed), the
    // cached identity must not keep them in the app.
    const resolveLaunchWorker = async (): Promise<Worker | null> => {
      const { worker, removed } = await fetchCurrentWorkerStatus();
      if (worker) return worker;
      if (removed) return null;
      const session = await getSession(); // local read, works offline
      if (!session?.user?.id) return null;
      return loadCachedAuthWorker(session.user.id);
    };
    resolveLaunchWorker().then((worker) => apply(worker));

    // React only to actual sign-in / sign-out / password-recovery. We
    // deliberately ignore USER_UPDATED and TOKEN_REFRESHED: re-fetching the
    // worker on those would (a) clobber the optimistic 'active' flip right after
    // a worker sets their password (USER_UPDATED reads the row before the status
    // write commits), and (b) needlessly reload all backend data on every hourly
    // token refresh.
    const unsubscribe = onAuthChange(async (event, session) => {
      // A recovery link establishes a session (arrives as PASSWORD_RECOVERY, or
      // as SIGNED_IN on some platforms). Flag it so the layouts route to the
      // password-reset screen instead of dropping the user on their home page.
      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecovery(true);
        const worker = session ? await fetchCurrentWorker() : null;
        apply(worker);
        return;
      }
      if (event !== 'SIGNED_IN' && event !== 'SIGNED_OUT') return;
      // Leaving a session clears any pending recovery state.
      if (event === 'SIGNED_OUT') setPasswordRecovery(false);
      // supabase-js can re-fire SIGNED_IN for an already-active session (e.g.
      // on tab refocus). Re-applying would replace authWorker with a fresh
      // object, re-fetch every collection, and tear down + reopen the realtime
      // channels for no reason — skip when this user is already signed in.
      if (
        event === 'SIGNED_IN' &&
        session?.user.id &&
        useAppStore.getState().authWorker?.id === session.user.id
      ) {
        return;
      }
      const worker = session ? await fetchCurrentWorker() : null;
      apply(worker);
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [setAuthWorker, setAuthResolved, setPasswordRecovery, loadBackendData, clearData]);

  // Feed live connectivity into the store: offline UI (sync chip, photo-area
  // messages) reads it, and coming back online pushes queued work immediately.
  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      // `isConnected: null` (unknown) counts as online so the UI never claims
      // "offline" without evidence.
      useAppStore.getState().setOnline(state.isConnected !== false);
    });
    return unsubscribe;
  }, []);
}
