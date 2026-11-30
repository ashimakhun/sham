// ARU-198: the tap handler: a tap opens its screen whether Sham was open, in the background or closed (AC 2), with the
// target's tab underneath from a closed app (AC 3), once (AC 4), never for a signed-out phone (AC 5), another account
// (AC 6) or a gated account (AC 7), after one reload of at most 10 seconds when the item isn't loaded (AC 9).
import { act, cleanup, render } from '@testing-library/react-native';
import type React from 'react';
import { Text } from 'react-native';

import { __resetNotificationTaps, NotificationTaps, TAP_RELOAD_TIMEOUT_MS, usePendingTap } from '@/components/NotificationTaps';
import type { useStore } from '@/lib/store';

import { courseA, fakeStore, hw, users } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

type Store = ReturnType<typeof useStore>;

jest.mock('@/lib/store', () => require('./helpers/mocks').store);
const mockRoute: { pathname: string; params: Record<string, string> } = { pathname: '/', params: {} };
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn(), canDismiss: jest.fn(() => true) },
  usePathname: () => mockRoute.pathname,
  useGlobalSearchParams: () => mockRoute.params,
}));

const { router } = require('expo-router') as {
  router: { push: jest.Mock; replace: jest.Mock; navigate: jest.Mock; dismissTo: jest.Mock; canDismiss: jest.Mock };
};
const N = require('expo-notifications') as {
  __setLastResponse: (r: unknown) => void;
  __tap: (r: unknown) => void;
  __reset: () => void;
  clearLastNotificationResponse: jest.Mock;
  DEFAULT_ACTION_IDENTIFIER: string;
};

const COURSE = '33333333-3333-4333-8333-333333333333';
const HOMEWORK = '66666666-6666-4666-8666-666666666666';
let n = 0;
const response = (data: unknown, actionIdentifier = N.DEFAULT_ACTION_IDENTIFIER) => ({
  actionIdentifier,
  notification: { date: 1_700_000_000_000 + ++n, request: { identifier: `push-${n}`, content: { title: 'Sham', body: 'x', data } } },
});
const chat = (to = 'S1') => response({ kind: 'chat_message', to, course_id: COURSE });

const approved = { ...users.S1, accessStatus: 'approved' as const };
const signedIn = (over: Partial<Store> = {}) =>
  fakeStore('S1', { session: {} as never, currentUser: approved, courses: [{ ...courseA, id: COURSE }], ...over });

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  });
};

function PendingProbe() {
  return <Text testID="pending">{String(usePendingTap())}</Text>;
}

// One handler at a time, as in the app: each test mounts a fresh one and unmounts it at the end.
const views: { unmount: () => void }[] = [];
let mountKey = 0;
async function mount(extra: React.ReactNode = null) {
  const key = ++mountKey;
  const tree = (
    <>
      <NotificationTaps key={key} />
      {extra}
    </>
  );
  const view = await render(tree);
  views.push(view);
  return {
    ...view,
    again: () => view.rerender(
      <>
        <NotificationTaps key={key} />
        {extra}
      </>,
    ),
  };
}
afterEach(async () => {
  await act(async () => {
    while (views.length) views.pop()!.unmount();
  });
  await cleanup();
});
beforeEach(() => {
  __resetNotificationTaps();
  N.__reset();
  jest.clearAllMocks();
  mockRoute.pathname = '/';
  mockRoute.params = {};
});

describe('AC 2 / AC 3: closed app', () => {
  it('waits for the data, then puts the tab underneath and opens the chat; the start screen keeps loading meanwhile', async () => {
    N.__setLastResponse(chat());
    setStore(signedIn({ dataLoaded: false }));
    const view = await mount(<PendingProbe />);
    await flush();
    expect(router.push).not.toHaveBeenCalled();
    expect(view.getByTestId('pending').props.children).toBe('true');
    // AC 4: read once, then cleared, so reopening the app later doesn't replay it.
    expect(N.clearLastNotificationResponse).toHaveBeenCalled();

    setStore(signedIn());
    await view.again();
    await flush();
    expect(router.replace).toHaveBeenCalledWith('/courses');
    expect(router.push).toHaveBeenCalledWith(`/courses/${COURSE}/chat`);
    expect(router.replace.mock.invocationCallOrder[0]).toBeLessThan(router.push.mock.invocationCallOrder[0]);
    expect(view.getByTestId('pending').props.children).toBe('false');
  });

  it('AC 4: mounting again (the app reopened) never replays the tap', async () => {
    N.__setLastResponse(chat());
    setStore(signedIn());
    await mount();
    await flush();
    expect(router.push).toHaveBeenCalledTimes(1);
    await act(async () => views.pop()!.unmount());
    await mount();
    await flush();
    expect(router.push).toHaveBeenCalledTimes(1);
  });
});

describe('open or in the background', () => {
  it('pushes the target on top of where I am (back returns there); no tab change', async () => {
    mockRoute.pathname = '/materials';
    setStore(signedIn());
    await mount();
    await flush();
    await act(async () => N.__tap(chat()));
    await flush();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledWith(`/courses/${COURSE}/chat`);
  });

  it('AC 4: the same response delivered twice opens one screen; already on that screen opens none', async () => {
    mockRoute.pathname = '/materials';
    setStore(signedIn());
    await mount();
    await flush();
    const r = chat();
    await act(async () => {
      N.__tap(r);
      N.__tap(r);
    });
    await flush();
    expect(router.push).toHaveBeenCalledTimes(1);
    mockRoute.pathname = `/courses/${COURSE}/chat`;
    await act(async () => N.__tap(chat()));
    await flush();
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('Several notifications: each tap opens its own target', async () => {
    mockRoute.pathname = '/materials';
    setStore(signedIn({ visibleHomework: [hw({ id: HOMEWORK })] }));
    await mount();
    await flush();
    await act(async () => N.__tap(chat()));
    await flush();
    await act(async () => N.__tap(response({ kind: 'homework_reviewed', to: 'S1', homework_id: HOMEWORK })));
    await flush();
    expect(router.push.mock.calls).toEqual([[`/courses/${COURSE}/chat`], [`/homework/${HOMEWORK}`]]);
  });

  // ARU-222: back to the tabs with dismissTo (navigate would push a second copy of them). ARU-199's daily reminder
  // is handled the same way.
  it.each([
    ['row 12', { sham: 'reminder', kind: 'photo_deletion', to: 'S1' }],
    ['the daily homework reminder', { kind: 'daily_homework', to: 'S1' }],
  ])('%s switches to the Homework tab (closing the screens above); nothing is pushed', async (_name, data) => {
    mockRoute.pathname = `/courses/${COURSE}/meetings/m/notes`;
    setStore(signedIn());
    await mount();
    await flush();
    await act(async () => N.__tap(response(data)));
    await flush();
    expect(router.dismissTo).toHaveBeenCalledWith('/homework');
    expect(router.navigate).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('another action than a tap (none today) and unknown data do nothing', async () => {
    mockRoute.pathname = '/materials';
    setStore(signedIn());
    await mount();
    await flush();
    await act(async () => {
      N.__tap(chat().notification && { ...chat(), actionIdentifier: 'reply' });
      N.__tap(response(undefined));
      N.__tap(response({ kind: 'new_kind', to: 'S1' }));
    });
    await flush();
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('AC 5-7: who is signed in', () => {
  it('AC 5: signed out → nothing opens, and signing in later doesn\'t continue the tap', async () => {
    N.__setLastResponse(chat());
    setStore(fakeStore(null, { session: null }));
    const view = await mount();
    await flush();
    setStore(signedIn());
    await view.again();
    await flush();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('AC 6: another account\'s notification opens nothing', async () => {
    N.__setLastResponse(chat('S2'));
    setStore(signedIn());
    await mount();
    await flush();
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([
    ['waiting', { currentUser: { ...approved, accessStatus: 'pending' as const } }],
    ['declined', { currentUser: { ...approved, accessStatus: 'rejected' as const } }],
    ['deactivated', { currentUser: { ...approved, accessStatus: 'deactivated' as const } }],
    ['agreements', { needsLegalAgreement: true }],
    ['username', { needsUsername: true }],
    ['recovery code', { needsRecoveryCode: true }],
  ])('AC 7: %s → the gate shows and the tap is dropped, also after the gate is passed', async (_name, over) => {
    N.__setLastResponse(chat());
    setStore(signedIn(over as Partial<Store>));
    const view = await mount();
    await flush();
    setStore(signedIn());
    await view.again();
    await flush();
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe('AC 9: the item isn\'t loaded yet', () => {
  it('reloads once, then opens with the newest data (rows 3 / 4 pick my homework sent meanwhile)', async () => {
    mockRoute.pathname = '/courses';
    const assignment = '55555555-5555-4555-8555-555555555555';
    let store = signedIn();
    const reloadOnce = jest.fn(async () => {
      store = signedIn({
        reloadOnce,
        assignments: [{ id: assignment } as never],
        visibleHomework: [hw({ id: 'mine', studentId: 'S1', assignmentId: assignment })],
      });
      setStore(store);
      await view.again();
    });
    store = signedIn({ reloadOnce });
    setStore(store);
    const view = await mount();
    await flush();
    await act(async () => N.__tap(response({ kind: 'new_homework', to: 'S1', assignment_id: assignment })));
    await flush();
    expect(reloadOnce).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/homework/mine');
  });

  it('loaded already → opens at once, no reload', async () => {
    mockRoute.pathname = '/courses';
    const store = signedIn();
    setStore(store);
    await mount();
    await flush();
    await act(async () => N.__tap(chat()));
    await flush();
    expect(store.reloadOnce).not.toHaveBeenCalled();
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('a reload that hangs (offline) is waited for at most 10 seconds, then the screen opens anyway ("not found")', async () => {
    jest.useFakeTimers();
    try {
      mockRoute.pathname = '/courses';
      const reloadOnce = jest.fn(() => new Promise<void>(() => {}));
      setStore(signedIn({ reloadOnce, courses: [] }));
      await mount();
      await act(async () => N.__tap(chat()));
      await act(async () => {
        await jest.advanceTimersByTimeAsync(10);
      });
      expect(reloadOnce).toHaveBeenCalledTimes(1);
      await act(async () => {
        await jest.advanceTimersByTimeAsync(TAP_RELOAD_TIMEOUT_MS - 100);
      });
      expect(router.push).not.toHaveBeenCalled();
      await act(async () => {
        await jest.advanceTimersByTimeAsync(200);
      });
      expect(router.push).toHaveBeenCalledWith(`/courses/${COURSE}/chat`);
      expect(TAP_RELOAD_TIMEOUT_MS).toBe(10_000);
    } finally {
      jest.useRealTimers();
    }
  });

  it('signed out while the reload ran → the tap is dropped', async () => {
    mockRoute.pathname = '/courses';
    const reloadOnce = jest.fn(async () => {
      setStore(fakeStore(null, { session: null }));
      await view.again();
    });
    setStore(signedIn({ reloadOnce, courses: [] }));
    const view = await mount();
    await flush();
    await act(async () => N.__tap(chat()));
    await flush();
    expect(router.push).not.toHaveBeenCalled();
  });
});
