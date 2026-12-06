// ARU-256: the real StoreProvider against a fake Supabase client. Publishing a post saves the title trimmed, and an
// empty or only-spaces title as null (never ''); a loaded post without a title has no title (not null, not '').
import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { StoreProvider, useStore } from '@/lib/store';

const mockState = {
  materials: [] as Record<string, unknown>[],
  inserts: [] as { table: string; row: unknown }[],
  insertError: null as { message: string; code?: string; hint?: string } | null,
};

jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    const q: Record<string, unknown> = {};
    let inserting = false;
    for (const m of ['select', 'delete', 'update', 'upsert', 'eq', 'limit', 'lt', 'or', 'in', 'order']) q[m] = () => q;
    q.insert = (row: unknown) => {
      inserting = true;
      mockState.inserts.push({ table, row });
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown) => {
      if (inserting) return resolve({ data: null, error: table === 'materials' ? mockState.insertError : null });
      if (table === 'profiles') {
        return resolve({ data: [{ id: 'M', full_name: 'Mentor Max', role: 'mentor', access_status: 'approved' }], error: null });
      }
      if (table === 'materials') return resolve({ data: mockState.materials, error: null });
      return resolve({ data: [], error: null });
    };
    return q;
  };
  const c: Record<string, unknown> = {};
  c.on = () => c;
  c.subscribe = () => c;
  return {
    supabase: {
      auth: {
        getSession: () => ok({ session: { user: { id: 'M' } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => query(table),
      rpc: () => ok([]),
      channel: () => c,
      removeChannel: () => {},
      storage: { from: () => ({ createSignedUrls: () => ok([]) }) },
    },
  };
});

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return <Text>{store.currentUser?.name}</Text>;
}
async function mount() {
  await render(
    <StoreProvider>
      <Probe />
    </StoreProvider>,
  );
  await act(async () => {});
  await act(async () => {});
}
const posted = () => mockState.inserts.filter((i) => i.table === 'materials').map((i) => i.row);
const row = (id: string, title: string | null) => ({
  id,
  teacher_id: 'M',
  title,
  body: `Body ${id}`,
  link: null,
  created_at: '2026-12-01T10:00:00.000Z',
});

beforeEach(() => {
  mockState.materials = [];
  mockState.inserts = [];
  mockState.insertError = null;
});

it.each([
  ['an empty title', ''],
  ['a title of only spaces', '   '],
])('AC 2 / AC 4: %s is saved as null, with the text trimmed', async (_case, title) => {
  await mount();
  await act(async () => {
    await store.addMaterial({ title, body: '  No lesson tomorrow  ', link: '' });
  });
  expect(posted()).toEqual([{ teacher_id: 'M', title: null, body: 'No lesson tomorrow', link: null }]);
});

it('AC 2: a post sent with no title at all is saved as null', async () => {
  await mount();
  await act(async () => {
    await store.addMaterial({ body: 'Text only' });
  });
  expect(posted()).toEqual([{ teacher_id: 'M', title: null, body: 'Text only', link: null }]);
});

it('AC 4: a title with spaces around it is saved trimmed', async () => {
  await mount();
  await act(async () => {
    await store.addMaterial({ title: '  Урок 3  ', body: 'Decimals', link: ' https://a.b ' });
  });
  expect(posted()).toEqual([{ teacher_id: 'M', title: 'Урок 3', body: 'Decimals', link: 'https://a.b' }]);
});

it('AC 5: a refusal by the word filter is thrown, with or without a title', async () => {
  mockState.insertError = {
    message: "This text contains words that aren't allowed. Please change it.",
    code: '23514',
    hint: 'sham:text_not_allowed',
  };
  await mount();
  await expect(store.addMaterial({ title: '', body: 'bad' })).rejects.toThrow(/aren't allowed/);
  await expect(store.addMaterial({ title: 'Title', body: 'bad' })).rejects.toThrow(/aren't allowed/);
});

it('a loaded post without a title has no title: null and blank both map to undefined; a title is kept', async () => {
  mockState.materials = [row('a', null), row('b', '   '), row('c', 'Lesson 3')];
  await mount();
  const byId = Object.fromEntries(store.materials.map((m) => [m.id, m]));
  expect(byId.a.title).toBeUndefined();
  expect(byId.b.title).toBeUndefined();
  expect(byId.c.title).toBe('Lesson 3');
  expect(byId.a.body).toBe('Body a');
});
