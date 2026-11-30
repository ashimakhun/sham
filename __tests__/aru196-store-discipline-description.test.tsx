// ARU-196: the real StoreProvider against a fake Supabase client. Disciplines load with their description ('' before
// 0087 runs); a new discipline sends a trimmed description only when there is one; setDisciplineDescription is a plain
// update by id (no RPC) that reloads, reports "Discipline not found." for 0 rows and the network message offline.
import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { StoreProvider, useStore } from '@/lib/store';

type Write = { table: string; op: string; row?: Record<string, unknown>; eq: [string, unknown][] };
const mockState = {
  disciplines: [] as Record<string, unknown>[],
  disciplinesError: null as null | { code: string; message: string },
  writes: [] as Write[],
  rpcs: [] as [string, unknown][],
  insertError: null as null | { code: string; message: string },
  updateRows: [{ id: 'D1' }] as unknown[],
  /** 'throw': the request never gets an answer; 'fetch': supabase-js's fetch error (no code, no hint). */
  me: 'T',
  offline: null as null | 'throw' | 'fetch',
  updateError: null as null | { code: string; message: string; hint?: string },
};

jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    let write: Write | null = null;
    const eqs: [string, unknown][] = [];
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'limit', 'lt', 'or', 'in']) q[m] = () => q;
    q.eq = (col: string, v: unknown) => {
      eqs.push([col, v]);
      return q;
    };
    q.insert = (row: Record<string, unknown>) => {
      write = { table, op: 'insert', row, eq: eqs };
      return q;
    };
    q.update = (row: Record<string, unknown>) => {
      write = { table, op: 'update', row, eq: eqs };
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      if (write) {
        mockState.writes.push(write);
        if (mockState.offline === 'throw') return reject(new TypeError('Network request failed'));
        if (mockState.offline === 'fetch') return resolve({ data: null, error: { message: 'TypeError: Failed to fetch' } });
        if (write.op === 'update' && mockState.updateError) return resolve({ data: null, error: mockState.updateError });
        if (write.op === 'insert' && mockState.insertError) return resolve({ data: null, error: mockState.insertError });
        if (write.op === 'update') return resolve({ data: mockState.updateRows, error: null });
        return resolve({ data: null, error: null });
      }
      if (table === 'profiles')
        return resolve({
          data: [
            { id: 'T', full_name: 'Teacher Tess', role: 'teacher', access_status: 'approved' },
            { id: 'M', full_name: 'Mentor Max', role: 'mentor', access_status: 'approved' },
          ],
          error: null,
        });
      if (table === 'disciplines')
        return resolve(
          mockState.disciplinesError
            ? { data: null, error: mockState.disciplinesError }
            : { data: mockState.disciplines, error: null },
        );
      return resolve({ data: [], error: null });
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
        getSession: () => ok({ session: { user: { id: mockState.me } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => query(table),
      rpc: (name: string, args: unknown) => {
        mockState.rpcs.push([name, args]);
        return ok([]);
      },
      channel,
      removeChannel: () => {},
      storage: { from: () => ({ remove: () => ok([]), createSignedUrls: () => ok([]) }) },
    },
  };
});

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return <Text>{store.disciplines.length}</Text>;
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
const row = (id: string, name: string, hidden = false, description?: string): Record<string, unknown> => ({
  id,
  name,
  hidden,
  ...(description === undefined ? {} : { description }),
  created_by: 'T',
  created_at: '2026-11-01T10:00:00Z',
});
const disciplineWrites = () => mockState.writes.filter((w) => w.table === 'disciplines');

beforeEach(() => {
  mockState.disciplines = [row('D1', 'Math', false, '**Numbers**'), row('D2', 'Art')];
  mockState.disciplinesError = null;
  mockState.writes = [];
  mockState.rpcs = [];
  mockState.insertError = null;
  mockState.updateRows = [{ id: 'D1' }];
  mockState.offline = null;
  mockState.updateError = null;
});

const NETWORK = 'Could not reach the server. Check your connection and try again.';

it('loads the description; a row without the column (before 0087) or with null is ""', async () => {
  mockState.disciplines = [row('D1', 'Math', false, '**Numbers**'), row('D2', 'Art'), { ...row('D3', 'Old'), description: null }];
  await mount();
  expect(store.getDiscipline('D1')?.description).toBe('**Numbers**');
  expect(store.getDiscipline('D2')?.description).toBe('');
  expect(store.getDiscipline('D3')?.description).toBe('');
});

it('AC 1 / AC 7: a new discipline sends the description trimmed, with its marks', async () => {
  await mount();
  await act(() => store.addDiscipline({ id: 'N1', name: ' Music ', hidden: false, description: ' \n**Scales**\n- one \n' }));
  expect(disciplineWrites()).toEqual([
    { table: 'disciplines', op: 'insert', row: { id: 'N1', name: 'Music', hidden: false, description: '**Scales**\n- one' }, eq: [] },
  ]);
});

it.each([[undefined], [''], ['  \n\t ']])('AC 1: description %p is not sent at all (works before 0087)', async (description) => {
  await mount();
  await act(() => store.addDiscipline({ id: 'N1', name: 'Music', hidden: true, description }));
  expect(disciplineWrites()).toEqual([{ table: 'disciplines', op: 'insert', row: { id: 'N1', name: 'Music', hidden: true }, eq: [] }]);
});

it('AC 1: a retry of a create that went through still gives the duplicate-name message', async () => {
  await mount();
  mockState.insertError = { code: '23505', message: 'duplicate key value' };
  await expect(store.addDiscipline({ id: 'N1', name: 'Music', hidden: false, description: 'x' })).rejects.toThrow(
    'A discipline with this name already exists.',
  );
});

it.each(['throw', 'fetch'] as const)('AC 9: offline (%s) on create gives the network message', async (mode) => {
  await mount();
  mockState.offline = mode;
  await expect(store.addDiscipline({ id: 'N1', name: 'Music', hidden: false, description: 'x' })).rejects.toThrow(NETWORK);
});

it('AC 2: setDisciplineDescription is a plain update of description by id, trimmed, and no RPC', async () => {
  await mount();
  mockState.rpcs = [];
  await act(() => store.setDisciplineDescription('D1', '  New **text** \n'));
  expect(disciplineWrites()).toEqual([{ table: 'disciplines', op: 'update', row: { description: 'New **text**' }, eq: [['id', 'D1']] }]);
  expect(mockState.rpcs.filter(([name]) => /description|discipline/.test(name))).toEqual([]);
});

it('AC 2: clearing saves "", and the store reloads so everyone sees the new value', async () => {
  await mount();
  mockState.disciplines = [row('D1', 'Math'), row('D2', 'Art')];
  await act(() => store.setDisciplineDescription('D1', '   '));
  expect(disciplineWrites()[0].row).toEqual({ description: '' });
  expect(store.getDiscipline('D1')?.description).toBe('');
});

it('AC 9: 0 rows changed (deleted meanwhile, or not the teacher) is "Discipline not found."', async () => {
  await mount();
  mockState.updateRows = [];
  await expect(store.setDisciplineDescription('D1', 'x')).rejects.toThrow('Discipline not found.');
});

it.each(['throw', 'fetch'] as const)('AC 9: offline (%s) on save gives the network message and nothing changes', async (mode) => {
  await mount();
  mockState.offline = mode;
  await expect(store.setDisciplineDescription('D1', 'x')).rejects.toThrow(NETWORK);
  expect(store.getDiscipline('D1')?.description).toBe('**Numbers**');
});

it('a database error keeps its own message', async () => {
  await mount();
  mockState.updateError = { code: '42501', message: 'permission denied for table disciplines' };
  await expect(store.setDisciplineDescription('D1', 'x')).rejects.toThrow();
  await expect(store.setDisciplineDescription('D1', 'x')).rejects.not.toThrow(NETWORK);
});

it('AC 5: a mentor is refused before any network call', async () => {
  mockState.me = 'M';
  await mount();
  await expect(store.setDisciplineDescription('D1', 'x')).rejects.toThrow();
  expect(disciplineWrites()).toEqual([]);
  mockState.me = 'T';
});
