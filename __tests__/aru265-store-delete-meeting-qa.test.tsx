// QA ARU-265 through the real store and a fake Supabase client: deleteMeeting calls delete_meeting with the meeting
// and reloads (AC 4); "Meeting not found" (deleted elsewhere) is done, not an error (AC 7); the two refusals show
// their texts in English and Russian (AC 5, AC 13); a student can't call it.
import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { setCurrentLanguage } from '@/i18n';
import RU from '@/i18n/ru.json';
import { StoreProvider, useStore } from '@/lib/store';

const mockState = {
  role: 'mentor',
  rpcError: null as null | Record<string, string>,
  rpcCalls: [] as [string, unknown][],
  meetingLoads: 0,
};
jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'limit', 'lt', 'or', 'in', 'eq', 'is', 'gte', 'lte', 'range', 'maybeSingle', 'single'])
      q[m] = () => q;
    q.then = (resolve: (v: unknown) => unknown) => {
      if (table === 'profiles')
        return resolve({ data: [{ id: 'M', full_name: 'Mentor Max', role: mockState.role, access_status: 'approved' }], error: null });
      if (table === 'course_meetings') mockState.meetingLoads += 1;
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
        getSession: () => ok({ session: { user: { id: 'M' } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => query(table),
      rpc: (name: string, args: unknown) => {
        if (name === 'delete_meeting') {
          mockState.rpcCalls.push([name, args]);
          if (mockState.rpcError) return Promise.resolve({ data: null, error: mockState.rpcError });
        }
        return Promise.resolve({ data: [], error: null });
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
  return <Text>probe</Text>;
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

beforeEach(() => {
  mockState.role = 'mentor';
  mockState.rpcError = null;
  mockState.rpcCalls = [];
  mockState.meetingLoads = 0;
});
afterEach(() => setCurrentLanguage('en'));

it('AC 4: calls delete_meeting with the meeting, then reloads', async () => {
  await mount();
  const before = mockState.meetingLoads;
  await act(async () => store.deleteMeeting('MEET'));
  expect(mockState.rpcCalls).toEqual([['delete_meeting', { meeting: 'MEET' }]]);
  expect(mockState.meetingLoads).toBeGreaterThan(before);
});

it('AC 7: "Meeting not found" (already deleted) is done, not an error', async () => {
  await mount();
  mockState.rpcError = { message: 'Meeting not found.', code: 'P0002', hint: 'sham:meeting_not_found', details: '' };
  await expect(store.deleteMeeting('MEET')).resolves.toBeUndefined();
});

it.each([
  ['sham:meeting_delete_has_homework', "Listeners have sent homework for this meeting, so it can't be deleted.", '23514'],
  ['sham:meeting_delete_role', "Only the course's owner or the teacher can delete a meeting.", '42501'],
])('AC 5 / AC 13: %s in English and Russian', async (hint, message, code) => {
  await mount();
  mockState.rpcError = { message, code, hint, details: '' };
  await expect(store.deleteMeeting('MEET')).rejects.toThrow(new Error(message));
  setCurrentLanguage('ru');
  const key = `db.${hint.replace('sham:', '')}`;
  await expect(store.deleteMeeting('MEET')).rejects.toThrow(new Error((RU as Record<string, string>)[key]));
});

it('a student is refused before any request', async () => {
  mockState.role = 'student';
  await mount();
  await expect(store.deleteMeeting('MEET')).rejects.toThrow();
  expect(mockState.rpcCalls).toEqual([]);
});
