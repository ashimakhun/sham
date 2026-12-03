// ARU-193 (QA): gaps left by aru193-homework-sent.test.tsx and homework-reminder.test.ts.
//   * AC 6: the "Reminder sent …" line around midnight and in other time zones.
//   * AC 11: a refusal that isn't "too soon" shows the database's text and reloads; "nobody is missing any more"
//     reloads silently.
//   * AC 4 / AC 5 / AC 7: the exact English and Russian texts, the Russian plural of the confirmation.
//   * Data: migration 0083 only adds (no alter / drop / replace of anything older, no data statements).
// (The Edge Function's QA checks are in supabase/functions/_shared/homework-reminder-qa.test.ts.)
import { fireEvent, render, screen } from '@testing-library/react-native';

import HomeworkSentScreen from '@/app/courses/[id]/meetings/[meetingId]/homework-sent';
import { translate } from '@/i18n';
import en from '@/i18n/en.json';
import notes from '@/i18n/notes.json';
import ru from '@/i18n/ru.json';
import { reminderSentText } from '@/lib/homeworkSent';
import type { HomeworkAssignment, Meeting } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

type RpcAnswer = { data: unknown; error: null | { message: string; code?: string; hint?: string } };
const mockRpc = jest.fn<Promise<RpcAnswer>, [string, Record<string, unknown>]>();

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: (fn: string, args: Record<string, unknown>) => mockRpc(fn, args) } }));
jest.mock('@/lib/confirm', () => ({ confirmAction: async () => true }));

// Paths are relative to the repo root (Jest's working directory), as in aru74-migration-numbers-qa.test.ts.
const fs = jest.requireActual<{
  readFileSync: (file: string, encoding: 'utf8') => string;
  readdirSync: (dir: string) => string[];
}>('fs');
const read = (path: string) => fs.readFileSync(`${path}`, 'utf8');

describe('AC 6: the "Reminder sent" line at the edges of a day', () => {
  const TZ = 'Asia/Almaty'; // UTC+5
  // Sent at 23:50 on 27 Nov in Almaty.
  const late = { sentAt: '2026-11-27T18:50:00.000Z', nextAt: '2026-11-28T18:50:00.000Z', canRemind: false };

  it('sent at 23:50, read at 23:55 the same evening: today\'s form', () => {
    const now = new Date('2026-11-27T18:55:00.000Z');
    expect(reminderSentText('en', late, now, TZ)).toBe('Reminder sent at 23:50 · next one possible at 23:50 tomorrow');
  });

  it('sent at 23:50, read at 00:10: "on 27 Nov", and the next one is today', () => {
    const now = new Date('2026-11-27T19:10:00.000Z');
    expect(reminderSentText('en', late, now, TZ)).toBe('Reminder sent on 27 Nov at 23:50 · next one possible today at 23:50');
    expect(reminderSentText('ru', late, now, TZ)).toBe(
      'Напоминание отправлено 27 ноября в 23:50 · следующее можно отправить сегодня в 23:50',
    );
  });

  it('the day is the viewer\'s, not UTC\'s: the same moments read in Los Angeles are one day', () => {
    const now = new Date('2026-11-27T19:10:00.000Z');
    expect(reminderSentText('en', late, now, 'America/Los_Angeles')).toBe(
      'Reminder sent at 10:50 · next one possible at 10:50 tomorrow',
    );
  });

  it('midnight is 00:05, never 24:05', () => {
    const midnight = { sentAt: '2026-11-27T19:05:00.000Z', nextAt: '2026-11-28T19:05:00.000Z', canRemind: false };
    expect(reminderSentText('en', midnight, new Date('2026-11-27T20:00:00.000Z'), TZ)).toBe(
      'Reminder sent at 00:05 · next one possible at 00:05 tomorrow',
    );
    expect(reminderSentText('ru', midnight, new Date('2026-11-27T20:00:00.000Z'), TZ)).toBe(
      'Напоминание отправлено в 00:05 · следующее можно отправить завтра в 00:05',
    );
  });

  it('a clock change in between (Berlin, 24 h later is 13:05, not 14:05) shows the real next time', () => {
    // Sent 14:05 CEST on 24 Oct 2026; clocks go back on 25 Oct.
    const dst = { sentAt: '2026-10-24T12:05:00.000Z', nextAt: '2026-10-25T12:05:00.000Z', canRemind: false };
    expect(reminderSentText('en', dst, new Date('2026-10-24T13:00:00.000Z'), 'Europe/Berlin')).toBe(
      'Reminder sent at 14:05 · next one possible at 13:05 tomorrow',
    );
  });
});

describe('AC 11: refusals', () => {
  const HOUR = 3600e3;
  const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
  const C: Meeting = { id: 'C', courseId: 'A', startsAt: at(-20), topic: 'Meeting', status: 'completed', createdById: 'M', createdAt: at(-100) };
  const asg: HomeworkAssignment = {
    id: 'a-C', meetingId: 'C', courseId: 'A', title: 'Essay on fractions', description: '', createdById: 'M', createdAt: at(-19), dueAt: at(48),
  };
  const db = {
    list: [
      { user_id: 'u1', full_name: 'Ada', sent: true },
      { user_id: 'u2', full_name: 'Bob', sent: false },
    ] as unknown[],
    remind: { data: 1, error: null } as RpcAnswer,
  };
  const calls = (fn: string) => mockRpc.mock.calls.filter(([name]) => name === fn).length;
  const show = async (who: string) => {
    setStore(fakeStore(who, { courseMembers: [member('A', 'S1')], meetings: [C], assignments: [asg], assignmentSentCounts: { 'a-C': { sent: 1, listeners: 2 } } }));
    params.id = 'A';
    params.meetingId = 'C';
    await render(<HomeworkSentScreen />);
  };
  beforeEach(() => {
    jest.clearAllMocks();
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'homework_sent_list') return { data: db.list, error: null };
      if (fn === 'homework_reminder_status') return { data: [{ sent_at: null, next_at: null, can_remind: true }], error: null };
      return db.remind;
    });
  });

  it('the server says "not allowed" (for example the mentor was just added as a listener): its text is shown, and the screen reloads', async () => {
    db.remind = {
      data: null,
      // English shows the server's own message (ARU-111), which is the catalog's db.* text.
      error: { message: en['db.homework_reminder_not_allowed'], code: '42501', hint: 'sham:homework_reminder_not_allowed' },
    };
    await show('M'); // ARU-224: the owner opens the screen (before: N, a mentor outside the course)
    await fireEvent.press(await screen.findByTestId('homework-sent-remind'));
    expect(await screen.findByText(en['db.homework_reminder_not_allowed'])).toBeTruthy();
    expect(calls('remind_missing_homework')).toBe(1);
    expect(calls('homework_sent_list')).toBe(2);
    expect(screen.queryByText(/Couldn't send/)).toBeNull();
  });

  it('everyone has sent meanwhile ("nobody"): no error, the reload shows the empty state and no button', async () => {
    db.remind = { data: null, error: { message: 'Everyone has sent their homework.', code: '55000', hint: 'sham:homework_reminder_nobody' } };
    await show('T');
    const button = await screen.findByTestId('homework-sent-remind');
    db.list = [
      { user_id: 'u1', full_name: 'Ada', sent: true },
      { user_id: 'u2', full_name: 'Bob', sent: true },
    ];
    await fireEvent.press(button);
    expect(await screen.findByText('Everyone has sent their homework.')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-remind')).toBeNull();
    expect(screen.queryByText(/Couldn't send/)).toBeNull();
  });
});

describe('texts', () => {
  const E = en as Record<string, string>;
  const R = ru as Record<string, string>;
  const N = notes as Record<string, string>;
  const added = Object.keys(E).filter((k) => k.startsWith('homeworkSent.') || k.startsWith('db.homework_reminder_'));

  it('the criteria\'s English texts, word for word', () => {
    expect(E['homeworkSent.title']).toBe('Homework sent');
    expect(translate('en', 'homeworkSent.didntSend', { n: 3 })).toBe("Didn't send (3)");
    expect(translate('en', 'homeworkSent.sent', { n: 5 })).toBe('Sent (5)');
    expect(E['homeworkSent.everyoneSent']).toBe('Everyone has sent their homework.');
    expect(E['homeworkSent.noListeners']).toBe('This course has no listeners yet.');
    expect(translate('en', 'homeworkSent.remindAll', { n: 3 })).toBe("Remind all who didn't send (3)");
    expect(translate('en', 'homeworkSent.confirmTitle', { count: 3 })).toBe('Send a reminder to 3 listeners?');
    expect(E['homeworkSent.loadError']).toBe('Could not load. Please try again.');
    expect(E['homeworkSent.sendFailed']).toBe("Couldn't send the reminder. Check your connection and try again.");
  });

  it('every new text has Russian and a translator\'s note, and no Russian text is left in English', () => {
    expect(added.length).toBe(28); // 26 + db.homework_reminder_checkers_only (ARU-224) + its _v2 (ARU-238)
    for (const k of added) {
      expect([k, typeof R[k]]).toEqual([k, 'string']);
      expect([k, /[а-яё]/i.test(R[k])]).toEqual([k, true]);
      const noteKey = k.replace(/_(one|few|many|other)$/, '');
      expect([k, Boolean(N[k] ?? N[noteKey] ?? N[`${noteKey}_one`])]).toEqual([k, true]);
    }
    expect(R['homeworkSent.title']).toBe('Кто отправил задание');
  });

  it.each([
    [1, 'Отправить напоминание 1 слушателю?'],
    [2, 'Отправить напоминание 2 слушателям?'],
    [5, 'Отправить напоминание 5 слушателям?'],
    [21, 'Отправить напоминание 21 слушателю?'],
  ])('Russian confirmation for %i', (count, text) => {
    expect(translate('ru', 'homeworkSent.confirmTitle', { count })).toBe(text);
  });

});

describe('data: migration 0083 only adds', () => {
  it('each refusal\'s English message in the migration is the catalog\'s db.* text (ARU-111: English shows the server\'s message)', () => {
    const migration = read('supabase/migrations/0083_homework_reminders.sql');
    const E = en as Record<string, string>;
    const codes = [...migration.matchAll(/hint = 'sham:(homework_reminder_\w+)'/g)].map((m) => m[1]);
    expect(codes.sort()).toEqual(['homework_reminder_nobody', 'homework_reminder_not_allowed', 'homework_reminder_not_completed', 'homework_reminder_not_found', 'homework_reminder_too_soon']);
    for (const code of codes) expect([code, migration.includes(`'${E[`db.${code}`].replace(/'/g, "''")}'`)]).toEqual([code, true]);
  });

  // Function bodies are checked by the database tests; here only the statements outside them.
  const sql = read('supabase/migrations/0083_homework_reminders.sql')
    .replace(/--.*$/gm, '')
    .replace(/\$\$[\s\S]*?\$\$/g, '$$body$$');

  it('no drop, no "create or replace", no data statement', () => {
    expect(sql).not.toMatch(/\bdrop\s/i);
    expect(sql).not.toMatch(/create\s+or\s+replace/i);
    expect(sql).not.toMatch(/^\s*(update|delete|insert|truncate)\s/im);
  });

  it('alter table, policies, triggers, indexes and table grants touch homework_reminders only', () => {
    const targets = [
      ...sql.matchAll(/alter\s+table\s+(\w+)/gi),
      ...sql.matchAll(/create\s+policy\s+"[^"]+"\s+on\s+(\w+)/gi),
      ...sql.matchAll(/create\s+trigger\s+\w+\s+[\s\S]*?\bon\s+(\w+)/gi),
      ...sql.matchAll(/create\s+index\s+\w+\s+on\s+(\w+)/gi),
      ...sql.matchAll(/(?:grant|revoke)\s+(?:all|select|insert|update|delete)[\w\s,]*\bon\s+(?!function)(\w+)/gi),
    ].map((m) => m[1]);
    expect(targets.length).toBeGreaterThanOrEqual(8);
    expect([...new Set(targets)]).toEqual(['homework_reminders']);
  });

  it('every function it creates is new (none exists in an earlier migration)', () => {
    const created = [...sql.matchAll(/create\s+function\s+(\w+)/gi)].map((m) => m[1]);
    expect(created.sort()).toEqual([
      'can_see_homework_sent',
      'homework_reminder_recipients',
      'homework_reminder_status',
      'homework_reminders_notify',
      'homework_sent_list',
      'remind_missing_homework',
    ]);
    const older = fs
      .readdirSync('supabase/migrations')
      .filter((f) => f < '0083')
      .map((f) => read(`supabase/migrations/${f}`))
      .join('\n');
    for (const name of created) expect([name, new RegExp(`function\\s+${name}\\s*\\(`, 'i').test(older)]).toEqual([name, false]);
  });
});
