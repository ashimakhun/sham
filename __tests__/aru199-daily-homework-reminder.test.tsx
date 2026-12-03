// ARU-199: the app side of the daily homework reminder.
// AC 6: the Daily homework reminder switch for every role, in its place, in English and Russian.
// AC 7: the real StoreProvider against a fake Supabase client saves the phone's time zone on the account on every
// load where it differs from the saved one (whatever the language choice), saves nothing when the phone gives none,
// and never shows an error. The reminder itself is sent by the server: the app schedules nothing for it.
import { act, render } from '@testing-library/react-native';
import * as Localization from 'expo-localization';
import { AppState, Text } from 'react-native';

import en from '@/i18n/en.json';
import notes from '@/i18n/notes.json';
import ru from '@/i18n/ru.json';
import { notificationSwitchesFor } from '@/lib/notificationSwitches';
import { StoreProvider, useStore } from '@/lib/store';
import { phoneTimeZone } from '@/lib/timeZone';

jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [{ languageTag: 'en-US', languageCode: 'en' }]),
  getCalendars: jest.fn(() => [{ timeZone: 'Europe/Moscow' }]),
}));

const mockProfile: Record<string, unknown> = {};
const mockUpdates: Record<string, unknown>[] = [];
const mockFail = { update: false as false | 'reject' | 'refuse' };

jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    let update: Record<string, unknown> | null = null;
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'eq', 'insert', 'delete', 'limit', 'lt', 'or', 'in']) q[m] = () => q;
    q.update = (values: Record<string, unknown>) => {
      update = values;
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
      if (table === 'profiles' && update) {
        mockUpdates.push(update);
        if (mockFail.update === 'reject') return reject(new Error('Network request failed'));
        if (mockFail.update === 'refuse') {
          return resolve({ data: null, error: { message: 'This time zone is not known.', code: '22023', hint: 'sham:time_zone_unknown' } });
        }
        // A saved value is what the next load reads.
        Object.assign(mockProfile, update);
        return resolve({ data: null, error: null });
      }
      if (table === 'profiles') {
        return resolve({ data: [{ id: 'S1', full_name: 'Student Sam', role: 'student', access_status: 'approved', ...mockProfile }], error: null });
      }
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
        getUser: () => ok({ user: { id: 'S1' } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => query(table),
      rpc: () => ok([]),
      channel,
      removeChannel: () => {},
      storage: { from: () => ({ createSignedUrls: () => ok([]) }) },
    },
  };
});

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return <Text>{store.currentUser?.role ?? 'none'}</Text>;
}
const flush = () => act(async () => {});
async function start() {
  const view = await render(
    <StoreProvider>
      <Probe />
    </StoreProvider>,
  );
  await flush();
  await flush();
  return view;
}
async function reload() {
  await act(async () => {
    await store.refresh();
  });
  await flush();
}

const phoneZone = (zone: string | null) => (Localization.getCalendars as jest.Mock).mockReturnValue([{ timeZone: zone }]);
const zoneUpdates = () => mockUpdates.filter((u) => 'time_zone' in u);
let intl: jest.SpyInstance;
/** What Intl reports (the fallback when expo-localization gives no zone, as it can on web). */
const intlZone = (zone: string | undefined) =>
  intl.mockReturnValue({ resolvedOptions: () => ({ timeZone: zone }) } as unknown as Intl.DateTimeFormat);

beforeEach(() => {
  jest.spyOn(AppState, 'addEventListener').mockImplementation(
    () => ({ remove: () => {} }) as ReturnType<typeof AppState.addEventListener>,
  );
  for (const k of Object.keys(mockProfile)) delete mockProfile[k];
  mockUpdates.length = 0;
  mockFail.update = false;
  phoneZone('Europe/Moscow');
  intl = jest.spyOn(Intl, 'DateTimeFormat');
  intlZone('Asia/Almaty');
});
afterEach(() => jest.restoreAllMocks());

describe('AC 6: the Daily homework reminder switch', () => {
  it.each(['student', 'mentor'] as const)('%s: right after Homework due soon', (role) => {
    const kinds = notificationSwitchesFor(role, 'en').map((s) => s.kind);
    expect(kinds.indexOf('daily_homework')).toBe(kinds.indexOf('homework_due') + 1);
    expect(kinds.slice(0, 4)).toEqual(['meeting_started', 'new_homework', 'homework_due', 'daily_homework']);
    expect(kinds.filter((k) => k === 'daily_homework')).toHaveLength(1);
  });

  it('teacher: first in the list, and still no Homework due soon', () => {
    const kinds = notificationSwitchesFor('teacher', 'en').map((s) => s.kind);
    expect(kinds).toEqual(['daily_homework', 'homework_submitted', 'chat_message', 'general_chat', 'new_material', 'comments', 'meeting_notes', 'new_account']);
  });

  it('the other switches keep their order for every role', () => {
    expect(notificationSwitchesFor('mentor', 'en').map((s) => s.label)).toEqual([
      'Meeting started',
      'New homework',
      'Homework due soon',
      'Daily homework reminder',
      'Homework reviewed',
      'Photo deletion',
      'Homework submitted',
      'Chat messages',
      'General chat',
      'New materials',
      'Comments and likes',
      'Meeting notes',
    ]);
    expect(notificationSwitchesFor('student', 'en').map((s) => s.label)).toEqual([
      'Meeting started',
      'New homework',
      'Homework due soon',
      'Daily homework reminder',
      'Homework reviewed',
      'Photo deletion',
      'Chat messages',
      'General chat',
      'New materials',
      'Comments and likes',
      'Meeting notes',
    ]);
  });

  it.each(['student', 'mentor', 'teacher'] as const)('%s: the label in English and Russian', (role) => {
    const label = (lang: 'en' | 'ru') => notificationSwitchesFor(role, lang).find((s) => s.kind === 'daily_homework')?.label;
    expect(label('en')).toBe('Daily homework reminder');
    expect(label('ru')).toBe('Ежедневное напоминание о домашних заданиях');
  });

  it('the catalog has the new texts in both languages, with notes', () => {
    for (const key of ['notifications.switch.daily_homework', 'db.time_zone_unknown']) {
      expect((en as Record<string, string>)[key]).toBeTruthy();
      expect((ru as Record<string, string>)[key]).toMatch(/[а-яё]/i);
      expect((notes as Record<string, string>)[key]).toBeTruthy();
    }
    expect((en as Record<string, string>)['db.time_zone_unknown']).toBe('This time zone is not known.');
  });

  it('on by default: no settings row reads as on', async () => {
    await start();
    await act(async () => {
      await store.loadNotificationSettings();
    });
    expect(store.notificationSettings?.daily_homework).toBe(true);
  });

  it('it is a push from the server: the phone\'s own reminder code doesn\'t know the kind', () => {
    const fs = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');
    for (const file of ['src/lib/reminders.ts', 'src/lib/reminderScheduler.ts']) {
      expect(fs.readFileSync(file, 'utf8')).not.toContain('daily_homework');
    }
  });
});

describe('AC 7: phoneTimeZone()', () => {
  it('the phone\'s calendar time zone', () => {
    phoneZone('America/New_York');
    expect(phoneTimeZone()).toBe('America/New_York');
  });

  it.each([[null], [''], ['   '], [undefined]])('the calendar gives %p (as on web): the browser\'s Intl time zone', (zone) => {
    phoneZone(zone as string | null);
    intlZone('Europe/Berlin');
    expect(phoneTimeZone()).toBe('Europe/Berlin');
  });

  it('expo-localization throws or has no calendars: Intl', () => {
    (Localization.getCalendars as jest.Mock).mockImplementation(() => {
      throw new Error('no native module');
    });
    expect(phoneTimeZone()).toBe('Asia/Almaty');
    (Localization.getCalendars as jest.Mock).mockReturnValue([]);
    expect(phoneTimeZone()).toBe('Asia/Almaty');
  });

  it('neither gives a zone: null (nothing is saved)', () => {
    phoneZone(null);
    intlZone(undefined);
    expect(phoneTimeZone()).toBeNull();
    intl.mockImplementation(() => {
      throw new Error('no Intl');
    });
    expect(phoneTimeZone()).toBeNull();
  });

  it('a name with spaces or longer than 64 characters is not sent', () => {
    phoneZone('Not A Zone');
    intlZone('x'.repeat(65));
    expect(phoneTimeZone()).toBeNull();
  });
});

describe('AC 7: the app saves the time zone on the account', () => {
  it('nothing saved yet: saves the phone\'s time zone on load', async () => {
    Object.assign(mockProfile, { language: null, device_language: 'en', time_zone: null });
    await start();
    expect(zoneUpdates()).toEqual([{ time_zone: 'Europe/Moscow' }]);
  });

  it('a user who chose a language still gets it saved (unlike the phone language)', async () => {
    Object.assign(mockProfile, { language: 'ru', device_language: null, time_zone: null });
    await start();
    expect(mockUpdates).toEqual([{ time_zone: 'Europe/Moscow' }]);
  });

  it('the same zone as saved: writes nothing, on load and on every reload', async () => {
    Object.assign(mockProfile, { language: 'en', time_zone: 'Europe/Moscow' });
    await start();
    await reload();
    await reload();
    expect(mockUpdates).toEqual([]);
  });

  it('after travelling: the next load saves the new zone, once', async () => {
    Object.assign(mockProfile, { language: 'en', time_zone: 'Europe/Moscow' });
    await start();
    expect(zoneUpdates()).toEqual([]);
    phoneZone('Asia/Tokyo');
    await reload();
    expect(zoneUpdates()).toEqual([{ time_zone: 'Asia/Tokyo' }]);
    await reload();
    expect(zoneUpdates()).toEqual([{ time_zone: 'Asia/Tokyo' }]);
    // And back again.
    phoneZone('Europe/Moscow');
    await reload();
    expect(zoneUpdates()).toEqual([{ time_zone: 'Asia/Tokyo' }, { time_zone: 'Europe/Moscow' }]);
  });

  it('web: the browser\'s zone is saved when the calendar has none', async () => {
    phoneZone(null);
    intlZone('Europe/Berlin');
    Object.assign(mockProfile, { language: 'en', time_zone: null });
    await start();
    expect(zoneUpdates()).toEqual([{ time_zone: 'Europe/Berlin' }]);
  });

  it('the phone gives no zone: saves nothing and keeps what was saved', async () => {
    phoneZone(null);
    intlZone(undefined);
    Object.assign(mockProfile, { language: 'en', time_zone: 'Europe/Moscow' });
    await start();
    await reload();
    expect(mockUpdates).toEqual([]);
  });

  it('before migration 0086 (no time_zone column): writes nothing', async () => {
    Object.assign(mockProfile, { language: 'en' });
    await start();
    await reload();
    expect(mockUpdates).toEqual([]);
  });

  it('the server refuses the name: no error is shown, and it is tried once, not on every reload', async () => {
    mockFail.update = 'refuse';
    Object.assign(mockProfile, { language: 'en', time_zone: null });
    const view = await start();
    await reload();
    await reload();
    expect(zoneUpdates()).toEqual([{ time_zone: 'Europe/Moscow' }]);
    expect(JSON.stringify(view.toJSON())).not.toMatch(/time zone/i);
    expect(store.currentUser?.role).toBe('student');
  });

  it('offline: the save fails silently and the app still loads', async () => {
    mockFail.update = 'reject';
    Object.assign(mockProfile, { language: 'en', time_zone: null });
    await start();
    expect(zoneUpdates()).toEqual([{ time_zone: 'Europe/Moscow' }]);
    expect(store.currentUser?.role).toBe('student');
  });

  it('only the time zone is sent: no location, no address', async () => {
    Object.assign(mockProfile, { language: 'en', time_zone: null });
    await start();
    expect(Object.keys(zoneUpdates()[0])).toEqual(['time_zone']);
  });
});
