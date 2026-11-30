// ARU-198: a tap on a Sham notification (server push or reminder on the phone) opens the screen it's about, whether
// Sham was open, in the background or closed (AC 2). What each kind opens is in src/lib/notificationTap.ts (AC 14).
//
// * The tap is held until the store knows who is signed in. Signed out (AC 5), another account (AC 6) or an account
//   that sees a gate screen (waiting, declined, deactivated, agreements, username, recovery code; AC 7): the tap is
//   dropped, never continued later.
// * The screen's item already loaded → it opens at once. Otherwise the data is reloaded once (or the load already
//   running is awaited), for at most 10 seconds; then the screen opens anyway, with its "not found" if need be (AC 9).
// * From a closed app the start screen keeps its loading state until then (usePendingTap), then the target's tab is
//   put underneath, so back lands there (AC 3) and the Homework tab never flashes first (AC 2).
// * Each tap is handled once: the response that started the app is cleared after it is read, and a response already
//   handled is never handled again (AC 4). Already on that exact screen → nothing opens.
import * as Notifications from 'expo-notifications';
import { router, useGlobalSearchParams, usePathname } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

import { useStore, type Store } from '@/lib/store';
import { isSameScreen, parseTap, type Tap, tapTarget, type TapContext } from '@/lib/notificationTap';

/** AC 9: the longest a tap waits for the reload. */
export const TAP_RELOAD_TIMEOUT_MS = 10_000;
/** How long a tap from the background waits for Sham to be active (so the ARU-156 reload starts first, AC 9). */
const ACTIVE_WAIT_MS = 1_000;

// The tap waiting to be opened (one at a time: a newer tap replaces an older one still waiting).
let pending: Tap | null = null;
const listeners = new Set<() => void>();
const setPending = (tap: Tap | null) => {
  pending = tap;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
// Responses already taken (identifier and date), so the one that started the app is never handled twice (AC 4).
const taken = new Set<string>();

/** AC 2: true while a tap is waiting to open; the start screen keeps loading instead of showing the Homework tab. */
export function usePendingTap(): boolean {
  return useSyncExternalStore(subscribe, () => pending !== null, () => false);
}

/** Tests only. */
export function __resetNotificationTaps() {
  pending = null;
  taken.clear();
  listeners.forEach((l) => l());
}

/** Reads a tap from a notification response (taps only, not other actions); null when it isn't a new Sham tap. */
export function takeResponse(response: Notifications.NotificationResponse | null | undefined): Tap | null {
  if (!response) return null;
  if (response.actionIdentifier && response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return null;
  const notification = response.notification;
  const key = `${notification?.request?.identifier ?? ''}|${notification?.date ?? ''}`;
  if (taken.has(key)) return null;
  taken.add(key);
  return parseTap(notification?.request?.content?.data);
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function waitUntilActive(timeoutMs: number): Promise<void> {
  const state = AppState.currentState;
  if (state !== 'background' && state !== 'inactive') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') done();
    });
    function done() {
      clearTimeout(timer);
      sub.remove();
      resolve();
    }
  });
}

const contextOf = (store: Store, userId: string): TapContext => ({
  userId,
  courses: store.courses,
  meetings: store.meetings,
  assignments: store.assignments,
  homework: store.visibleHomework,
  materials: store.materials,
  materialFiles: store.materialFiles,
});

type Account = 'wait' | 'none' | { userId: string };

/** Who may open a tap now: wait (still loading), none (signed out or a gate screen) or the approved account. */
function accountOf(store: Store): Account {
  if (!store.ready) return 'wait';
  if (!store.session) return 'none';
  if (!store.dataLoaded) return 'wait';
  const user = store.currentUser;
  // As AccessGate: no status (before 0021) counts as approved.
  if (!user || (user.accessStatus && user.accessStatus !== 'approved')) return 'none';
  if (store.needsLegalAgreement || store.needsUsername || store.needsRecoveryCode) return 'none';
  return { userId: user.id };
}

export function NotificationTaps() {
  const store = useStore();
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const pendingTap = useSyncExternalStore(subscribe, () => pending, () => null);
  // The tap whose reload is running, and the last tap whose reload is done (AC 9: one reload per tap).
  const reloading = useRef<Tap | null>(null);
  const [reloaded, setReloaded] = useState<Tap | null>(null);

  // The tap that started the app, then every later tap (open or in the background).
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const take = (response: Notifications.NotificationResponse | null | undefined) => {
      const tap = takeResponse(response);
      if (tap) setPending(tap);
    };
    try {
      take(Notifications.getLastNotificationResponse());
      // AC 4: reopening the app later never replays it.
      Notifications.clearLastNotificationResponse();
    } catch {
      // No native module (tests, unsupported build): taps just open the app.
    }
    let sub: { remove: () => void } | undefined;
    try {
      sub = Notifications.addNotificationResponseReceivedListener((response) => {
        take(response);
        try {
          Notifications.clearLastNotificationResponse();
        } catch {
          // Nothing to clear.
        }
      });
    } catch {
      sub = undefined;
    }
    return () => sub?.remove();
  }, []);

  const account = accountOf(store);
  const accountKey = typeof account === 'string' ? account : account.userId;

  useEffect(() => {
    const tap = pendingTap;
    if (!tap || reloading.current === tap || accountKey === 'wait') return;
    const finish = () => {
      if (pending === tap) setPending(null);
    };
    // AC 5 / AC 7: the sign-in or gate screen shows as usual and the tap is not continued afterwards (this also drops
    // a tap whose account signed out during its reload).
    if (accountKey === 'none') return finish();
    try {
      // Rows 3 / 4 choose with the data of this render, so after the reload with the newest (homework sent meanwhile).
      const target = tapTarget(tap, contextOf(store, accountKey));
      // AC 6 (another account) or data the app can't use: Sham just opens where it was.
      if (!target) return finish();
      if (!target.loaded && reloaded !== tap) {
        // AC 9: one reload, or the one already running (the ARU-156 reload when back from the background), for at
        // most 10 seconds. Then this effect runs again with the new data and opens the screen, found or not.
        reloading.current = tap;
        const reloadOnce = store.reloadOnce;
        (async () => {
          await waitUntilActive(ACTIVE_WAIT_MS);
          await sleep(0);
          await Promise.race([reloadOnce(), sleep(TAP_RELOAD_TIMEOUT_MS)]);
        })()
          .catch(() => {})
          .finally(() => {
            reloading.current = null;
            setReloaded(tap);
          });
        return;
      }
      if (target.resetsToTab) {
        // Row 12 (AC 3): switch to the tab and close the screens above it. A screen with unsaved text shows its own
        // "discard changes?" first; keeping editing cancels this, and the tap is dropped.
        // ARU-222: from a screen above the tabs `navigate` pushes a second copy of the tabs. From the start screen
        // (closed app) the tabs replace it; above the tabs `dismissTo` goes back to them, which is what asks the
        // unsaved-text prompt; on another tab there is nothing to close and `navigate` switches the tab.
        if (pathname === '/') router.replace(target.tab as never);
        else if (pathname !== target.tab) {
          if (router.canDismiss()) router.dismissTo(target.tab as never);
          else router.navigate(target.tab as never);
        }
      } else if (!isSameScreen(target.href, pathname, params)) {
        // AC 4: nothing opens when I'm already on that exact screen.
        if (pathname === '/') {
          // From a closed app (still on the start screen): the target's tab underneath, so back goes there (AC 3).
          router.replace(target.tab as never);
        }
        router.push(target.href as never);
      }
    } catch {
      // A tap never breaks the app (AC 8).
    }
    finish();
  }, [pendingTap, accountKey, reloaded, store, pathname, params]);

  return null;
}
