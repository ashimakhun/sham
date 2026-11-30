// ARU-198 AC 9: a notification tap reloads the data once without the spinner (reloadOnce), and waits for the load
// already running (the ARU-156 reload when Sham comes back from the background) instead of starting a second one.
import { act, render } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';

import { StoreProvider, useStore } from '@/lib/store';

const mockState = {
  homework: [] as Record<string, unknown>[],
  signedRound: 0,
  fetches: [] as string[],
  rpcs: [] as string[],
  // While set, the homework fetch waits for release(): a load stays running.
  held: null as null | (() => void),
  hold: false,
};

jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'eq', 'insert', 'delete', 'update', 'limit', 'lt', 'or', 'in']) q[m] = () => q;
    q.then = (resolve: (v: unknown) => unknown) => {
      mockState.fetches.push(table);
      if (table === 'homework' && mockState.hold) {
        return new Promise<void>((done) => {
          mockState.held = done;
        }).then(() => resolve({ data: mockState.homework, error: null }));
      }
      const data =
        table === 'profiles'
          ? [{ id: 'M', full_name: 'M', role: 'mentor', access_status: 'approved' }]
          : table === 'homework'
            ? mockState.homework
            : [];
      return resolve({ data, error: null });
    };
    return q;
  };
  const channel = () => {
    const c: Record<string, unknown> = {};
    c.on = () => c;
    c.subscribe = () => c;
    return c;
  };
  return {
    supabase: {
      auth: {
        getSession: () => ok({ session: { user: { id: 'M' } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => query(table),
      rpc: (name: string) => {
        mockState.rpcs.push(name);
        return ok(name === 'general_chat_unread_count' ? 0 : []);
      },
      channel,
      removeChannel: () => {},
      storage: {
        from: () => ({
          // Each round of links is different, like real signed links with a new expiry.
          createSignedUrls: (paths: string[]) => {
            mockState.signedRound++;
            return ok(paths.map((path) => ({ path, signedUrl: `https://signed.example/${path}?round=${mockState.signedRound}` })));
          },
        }),
      },
    },
  };
});

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return <Text>{store.visibleHomework.length}</Text>;
}
const row = (id: string, photo_path: string | null = null) => ({
  id,
  student_id: 'S1',
  course_id: 'A',
  title: id,
  description: '',
  status: 'submitted',
  photo_path,
  created_at: `2026-11-11T10:0${id.length}:00.000Z`,
});

let view: Awaited<ReturnType<typeof render>> | null = null;
async function mount() {
  view = await render(
    <StoreProvider>
      <Probe />
    </StoreProvider>,
  );
  await act(async () => {});
  await act(async () => {});
}
const flush = async () => {
  await act(async () => {});
  await act(async () => {});
};
afterEach(async () => {
  await act(async () => {});
  await view?.unmount();
  view = null;
  jest.restoreAllMocks();
});

let listeners: ((s: string) => void)[] = [];
const goTo = (state: string) => act(async () => listeners.forEach((cb) => cb(state)));
beforeEach(() => {
  Object.assign(mockState, { homework: [row('h1')], signedRound: 0, fetches: [], rpcs: [], held: null, hold: false });
  listeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, cb) => {
    listeners.push(cb as (s: string) => void);
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
});

const homeworkFetches = () => mockState.fetches.filter((t) => t === 'homework').length;

it('reloadOnce() reloads once, without the pull-to-refresh spinner', async () => {
  await mount();
  mockState.fetches = [];
  mockState.homework = [row('h1'), row('h22')];
  let loadingSeen = false;
  await act(async () => {
    const p = store.reloadOnce();
    loadingSeen = store.loading;
    await p;
  });
  await flush();
  expect(homeworkFetches()).toBe(1);
  expect(loadingSeen).toBe(false);
  expect(store.loading).toBe(false);
  expect(store.visibleHomework.map((h) => h.id).sort()).toEqual(['h1', 'h22']);
});

it('back from the background with a load running: reloadOnce() waits for it, no second load', async () => {
  await mount();
  mockState.fetches = [];
  mockState.hold = true;
  await goTo('background');
  await goTo('active');
  expect(homeworkFetches()).toBe(1);
  let done = false;
  await act(async () => {
    store.reloadOnce().then(() => {
      done = true;
    });
  });
  expect(homeworkFetches()).toBe(1);
  expect(done).toBe(false);
  mockState.hold = false;
  mockState.homework = [row('h1'), row('h22')];
  await act(async () => mockState.held?.());
  await flush();
  expect(done).toBe(true);
  expect(homeworkFetches()).toBe(1);
  expect(store.visibleHomework.map((h) => h.id).sort()).toEqual(['h1', 'h22']);
});

it('a failing reload never throws', async () => {
  await mount();
  await expect(store.reloadOnce()).resolves.toBeUndefined();
});
