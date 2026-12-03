// QA ARU-235 through the real store and a fake Supabase client: setAttendance calls set_attendance with the meeting
// and the answer, then reloads; a row's attended false / true / missing (before 0094) reads as "didn't attend" /
// "attended" / "attended" (AC 13); a refusal shows today's db.attendance_* text, in Russian too (AC 5).
import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { setCurrentLanguage } from '@/i18n';
import RU from '@/i18n/ru.json';
import { myAttendance } from '@/lib/attendance';
import { StoreProvider, useStore } from '@/lib/store';

const mockState = {
  rpcError: null as null | Record<string, string>,
  rpcCalls: [] as [string, unknown][],
  attendance: [] as Record<string, unknown>[],
};
jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'limit', 'lt', 'or', 'in', 'eq', 'is', 'gte', 'lte', 'range', 'maybeSingle', 'single'])
      q[m] = () => q;
    q.then = (resolve: (v: unknown) => unknown) => {
      if (table === 'profiles')
        return resolve({ data: [{ id: 'S1', full_name: 'Student Sam', role: 'student', access_status: 'approved' }], error: null });
      if (table === 'meeting_attendance') return resolve({ data: mockState.attendance, error: null });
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
        getSession: () => ok({ session: { user: { id: 'S1' } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => query(table),
      rpc: (name: string, args: unknown) => {
        mockState.rpcCalls.push([name, args]);
        return Promise.resolve(mockState.rpcError ? { data: null, error: mockState.rpcError } : { data: [], error: null });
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
  mockState.rpcError = null;
  mockState.rpcCalls = [];
  mockState.attendance = [];
});
afterEach(() => setCurrentLanguage('en'));

it('setAttendance calls set_attendance with the meeting and the answer', async () => {
  await mount();
  await act(async () => store.setAttendance('MEET', false));
  await act(async () => store.setAttendance('MEET', true));
  // Other rpcs (unread counts) run on load; only the attendance ones matter here.
  expect(mockState.rpcCalls.filter(([name]) => name.includes('attendance'))).toEqual([
    ['set_attendance', { meeting: 'MEET', attended: false }],
    ['set_attendance', { meeting: 'MEET', attended: true }],
  ]);
});

it('AC 13: attended false / true / missing reads as no / yes / yes', async () => {
  mockState.attendance = [
    { meeting_id: 'M1', user_id: 'S1', marked_at: '2026-12-01T10:00:00Z', attended: false },
    { meeting_id: 'M2', user_id: 'S1', marked_at: '2026-12-01T10:00:00Z', attended: true },
    { meeting_id: 'M3', user_id: 'S1', marked_at: '2026-12-01T10:00:00Z' },
  ];
  await mount();
  expect(['M1', 'M2', 'M3', 'M4'].map((m) => myAttendance(m, 'S1', store.attendance))).toEqual([false, true, true, null]);
});

it('a changed answer elsewhere shows after the reload that follows a save', async () => {
  await mount();
  expect(myAttendance('M1', 'S1', store.attendance)).toBeNull();
  mockState.attendance = [{ meeting_id: 'M1', user_id: 'S1', marked_at: '2026-12-01T10:00:00Z', attended: false }];
  await act(async () => store.setAttendance('M1', false));
  expect(myAttendance('M1', 'S1', store.attendance)).toBe(false);
});

it.each([
  ['sham:attendance_canceled', "Attendance can't be changed for a canceled meeting.", 'db.attendance_canceled'],
  ['sham:attendance_not_started', 'Attendance can be marked once the meeting has started.', 'db.attendance_not_started'],
  ['sham:attendance_listeners_only', 'Only listeners of this course can mark attendance.', 'db.attendance_listeners_only'],
])('AC 5: %s shows today\'s text in English and Russian', async (hint, message, key) => {
  await mount();
  mockState.rpcError = { message, code: '23514', hint, details: '' };
  await expect(store.setAttendance('MEET', true)).rejects.toThrow(new Error(message));
  setCurrentLanguage('ru');
  await expect(store.setAttendance('MEET', true)).rejects.toThrow(new Error((RU as Record<string, string>)[key]));
});
