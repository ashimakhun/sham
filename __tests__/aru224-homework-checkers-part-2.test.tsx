// ARU-224: homework checkers, part 2 (app side). The link from "Homework sent: x of y" to the Homework sent screen,
// and the screen itself with its Remind button, are for the teacher, the course's owner and its homework checkers
// (before: the attendance rule, mentors who are not listeners). The count stays for everyone. A checker is a listener
// too, so they can be in the "didn't send" list themselves: the button never counts them. The database side is in
// supabase/tests/aru224_homework_checkers_notifications.test.sql; the push function in
// supabase/functions/_shared/homework-submitted-aru224.test.ts.
import { fireEvent, render, screen, within } from '@testing-library/react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import HomeworkSentScreen from '@/app/courses/[id]/meetings/[meetingId]/homework-sent';
import { dbErrorMessage } from '@/i18n';
import en from '@/i18n/en.json';
import notes from '@/i18n/notes.json';
import ru from '@/i18n/ru.json';
import { HomeworkReminderError, remindMissingHomework } from '@/lib/homeworkSent';
import { canSeeAttendance, canSeeHomeworkSent } from '@/lib/roles';
import type { AssignmentSentCount, HomeworkAssignment, HomeworkChecker, Meeting } from '@/lib/types';

import { courseA, fakeStore, member, users } from './helpers/fakeStore';
import { expoRouter, params, setStore } from './helpers/mocks';

type RpcAnswer = { data: unknown; error: null | { message: string; code?: string; hint?: string } };
const mockRpc = jest.fn<Promise<RpcAnswer>, [string, Record<string, unknown>]>();
const mockConfirm = jest.fn<Promise<boolean>, [string, string, string]>();

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: (fn: string, args: Record<string, unknown>) => mockRpc(fn, args) } }));
jest.mock('@/lib/confirm', () => ({
  confirmAction: (title: string, message: string, confirmText: string) => mockConfirm(title, message, confirmText),
}));

const fs = jest.requireActual<{ readFileSync: (file: string, encoding: 'utf8') => string }>('fs');

const HOUR = 60 * 60 * 1000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
// A completed meeting of course A (owner M) with homework.
const C: Meeting = {
  id: 'C',
  courseId: 'A',
  startsAt: at(-20),
  topic: 'Meeting',
  status: 'completed',
  createdById: 'M',
  createdAt: at(-100),
};
const assignment: HomeworkAssignment = {
  id: 'a-C',
  meetingId: 'C',
  courseId: 'A',
  title: 'Essay on fractions',
  description: '',
  createdById: 'M',
  createdAt: at(-19),
  dueAt: at(48),
};
const counts: Record<string, AssignmentSentCount> = { 'a-C': { sent: 1, listeners: 3 } };
// Listeners of A: the student S1 and the mentors M2 and N. M owns A, T is the teacher. M2 is A's checker unless a test
// says otherwise; N listens but doesn't check.
const members = [member('A', 'S1'), member('A', 'M2'), member('A', 'N')];
const M2_CHECKS: HomeworkChecker[] = [{ courseId: 'A', userId: 'M2' }];
const storeFor = (who: string, checkers: HomeworkChecker[] = M2_CHECKS, courseMembers = members) =>
  fakeStore(who, {
    courseMembers,
    homeworkCheckers: checkers,
    meetings: [C],
    assignments: [assignment],
    assignmentSentCounts: counts,
  });

const row = (id: string, name: string, sent: boolean) => ({ user_id: id, full_name: name, sent });
const db = {
  list: [] as unknown[],
  status: [{ sent_at: null, next_at: null, can_remind: true }] as unknown[],
  remind: { data: 1, error: null } as RpcAnswer,
};
const calls = (fn: string) => mockRpc.mock.calls.filter(([name]) => name === fn).length;

beforeEach(() => {
  jest.clearAllMocks();
  db.list = [row('S1', 'Student Sam', true), row('M2', 'Mentor Mo', false), row('N', 'Mentor Nina', false)];
  db.status = [{ sent_at: null, next_at: null, can_remind: true }];
  db.remind = { data: 1, error: null };
  mockConfirm.mockResolvedValue(true);
  mockRpc.mockImplementation(async (fn) => {
    if (fn === 'homework_sent_list') return { data: db.list, error: null };
    if (fn === 'homework_reminder_status') return { data: db.status, error: null };
    if (fn === 'remind_missing_homework') return db.remind;
    return { data: null, error: { message: `unexpected ${fn}`, code: 'X' } };
  });
});

describe('AC 5: the rule (owner, checkers, teacher)', () => {
  it.each([
    ['T', true, 'the teacher'],
    ['M', true, 'the owner'],
    ['M2', true, 'a checker'],
    ['N', false, 'a mentor listener who is not a checker'],
    ['S1', false, 'a student listener'],
    ['S2', false, 'a student outside the course'],
  ] as const)('%s: %s (%s)', (who, allowed, _what) => {
    expect(canSeeHomeworkSent(users[who], courseA, M2_CHECKS)).toBe(allowed);
  });

  it('a mentor who is not a listener was allowed before and is not any more; attendance keeps its own rule', () => {
    const outside = [member('A', 'S1')];
    expect(canSeeHomeworkSent(users.N, courseA, [])).toBe(false);
    expect(canSeeAttendance(users.N, courseA, outside)).toBe(true);
  });

  it('a checker of another course, a signed-out visitor and a missing course: no', () => {
    expect(canSeeHomeworkSent(users.M2, courseA, [{ courseId: 'B', userId: 'M2' }])).toBe(false);
    expect(canSeeHomeworkSent(null, courseA, M2_CHECKS)).toBe(false);
    expect(canSeeHomeworkSent(users.M2, undefined, M2_CHECKS)).toBe(false);
  });

  it('a course with no checkers: only its owner and the teacher', () => {
    expect(['T', 'M', 'M2', 'N', 'S1'].filter((w) => canSeeHomeworkSent(users[w], courseA, []))).toEqual(['T', 'M']);
  });
});

describe('AC 5 / AC 6: the line on the meeting tile', () => {
  const showCourse = async (who: string, checkers?: HomeworkChecker[], courseMembers = members) => {
    setStore(storeFor(who, checkers, courseMembers));
    params.id = 'A';
    return render(<CourseDetailScreen />);
  };

  it.each(['T', 'M', 'M2'] as const)('%s (teacher / owner / checker): the count is a link to the sent list', async (who) => {
    await showCourse(who);
    const line = screen.getByTestId('homework-sent-C');
    expect(line.props.accessibilityRole).toBe('link');
    expect(within(line).getByText('sent 1 of 3')).toBeTruthy();
    fireEvent.press(line);
    expect(expoRouter.router.push).toHaveBeenCalledWith({
      pathname: '/courses/[id]/meetings/[meetingId]/homework-sent',
      params: { id: 'A', meetingId: 'C' },
    });
  });

  it.each(['N', 'S1'] as const)('%s (a listener who is not a checker): the same count as plain text, no link', async (who) => {
    await showCourse(who);
    const line = screen.getByTestId('homework-sent-C');
    expect(line.props.accessibilityRole).toBeUndefined();
    // ARU-234 AC 13: the awaiting block is read with the homework title, deadline and count.
    expect(line.props.accessibilityLabel).toMatch(/^Homework «Essay on fractions», due .+, sent 1 of 3$/);
    expect(within(line).getByText('sent 1 of 3')).toBeTruthy();
    fireEvent.press(line);
    expect(expoRouter.router.push).not.toHaveBeenCalled();
  });

  it('a mentor who is not a listener (allowed before this story): the count, no link', async () => {
    await showCourse('N', M2_CHECKS, [member('A', 'S1'), member('A', 'M2')]);
    const line = screen.getByTestId('homework-sent-C');
    expect(line.props.accessibilityRole).toBeUndefined();
    expect(within(line).getByText('sent 1 of 3')).toBeTruthy();
  });

  it('AC 7: the link follows the checkers in the store, with no other step', async () => {
    const view = await showCourse('N');
    expect(screen.getByTestId('homework-sent-C').props.accessibilityRole).toBeUndefined();
    // The owner picks N: the store's checker rows change (realtime, ARU-223) and the tile re-renders.
    setStore(storeFor('N', [...M2_CHECKS, { courseId: 'A', userId: 'N' }]));
    await view.rerender(<CourseDetailScreen />);
    expect(screen.getByTestId('homework-sent-C').props.accessibilityRole).toBe('link');
    // And unpicks them again.
    setStore(storeFor('N', M2_CHECKS));
    await view.rerender(<CourseDetailScreen />);
    expect(screen.getByTestId('homework-sent-C').props.accessibilityRole).toBeUndefined();
  });

  it('the owner of a course with checkers keeps the link', async () => {
    await showCourse('M', [...M2_CHECKS, { courseId: 'A', userId: 'N' }]);
    expect(screen.getByTestId('homework-sent-C').props.accessibilityRole).toBe('link');
  });
});

describe('AC 5: the Homework sent screen', () => {
  const showScreen = async (who: string, checkers?: HomeworkChecker[], courseMembers = members) => {
    setStore(storeFor(who, checkers, courseMembers));
    params.id = 'A';
    params.meetingId = 'C';
    return render(<HomeworkSentScreen />);
  };

  it.each(['T', 'M', 'M2'] as const)('%s opens it: the lists are loaded', async (who) => {
    await showScreen(who);
    expect(await screen.findByTestId('homework-sent-missing')).toBeTruthy();
    expect(calls('homework_sent_list')).toBe(1);
    expect(calls('homework_reminder_status')).toBe(1);
  });

  it.each(['N', 'S1'] as const)('%s (a listener who is not a checker): the refusal, and nothing is asked from the server', async (who) => {
    await showScreen(who);
    expect(screen.getByText('Only the course owner, its homework checkers and the teacher can see who sent homework.')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-missing')).toBeNull();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('a mentor who is not a listener (allowed before this story): the refusal', async () => {
    await showScreen('N', M2_CHECKS, [member('A', 'S1'), member('A', 'M2')]);
    expect(screen.getByText(/^Only the course owner, its homework checkers and the teacher/)).toBeTruthy();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('the owner reminds: both missing listeners are counted, the checker included', async () => {
    await showScreen('M');
    const button = await screen.findByTestId('homework-sent-remind');
    expect(within(button).getByText('Remind')).toBeTruthy(); // ARU-267: the count is in the confirmation
    await fireEvent.press(button);
    expect(mockConfirm).toHaveBeenCalledWith('Send a reminder to 2 listeners?', expect.any(String), expect.any(String));
    expect(calls('remind_missing_homework')).toBe(1);
  });

  it('a checker who has not sent their own homework: listed as not sent, but the button counts only the others', async () => {
    await showScreen('M2');
    const missing = await screen.findByTestId('homework-sent-missing');
    expect(within(missing).getByText("Didn't send (2)")).toBeTruthy();
    expect(within(missing).getByText('Mentor Mo')).toBeTruthy();
    const button = screen.getByTestId('homework-sent-remind');
    expect(within(button).getByText('Remind')).toBeTruthy(); // ARU-267: the count is in the confirmation
    await fireEvent.press(button);
    expect(mockConfirm).toHaveBeenCalledWith('Send a reminder to 1 listener?', expect.any(String), expect.any(String));
    expect(mockRpc).toHaveBeenCalledWith('remind_missing_homework', { assignment: 'a-C' });
  });

  it('only the checker themselves is missing: their name is listed and there is no button', async () => {
    db.list = [row('S1', 'Student Sam', true), row('M2', 'Mentor Mo', false), row('N', 'Mentor Nina', true)];
    await showScreen('M2');
    const missing = await screen.findByTestId('homework-sent-missing');
    expect(within(missing).getByText("Didn't send (1)")).toBeTruthy();
    expect(within(missing).getByText('Mentor Mo')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-remind')).toBeNull();
    expect(calls('remind_missing_homework')).toBe(0);
  });

  it('for the owner the same list still offers the button (the checker can be reminded)', async () => {
    db.list = [row('S1', 'Student Sam', true), row('M2', 'Mentor Mo', false), row('N', 'Mentor Nina', true)];
    await showScreen('M');
    const button = await screen.findByTestId('homework-sent-remind');
    expect(within(button).getByText('Remind')).toBeTruthy();
    await fireEvent.press(button); // ARU-267: the count moved from the button to the confirmation
    expect(mockConfirm).toHaveBeenCalledWith('Send a reminder to 1 listener?', expect.any(String), expect.any(String));
  });

  it('a checker removed while the screen is open: the server refuses with the new text, shown on the screen', async () => {
    db.remind = {
      data: null,
      error: { message: en['db.homework_reminder_checkers_only'], code: '42501', hint: 'sham:homework_reminder_checkers_only' },
    };
    await showScreen('M2');
    await fireEvent.press(await screen.findByTestId('homework-sent-remind'));
    expect(await screen.findByText('Only the course owner, its homework checkers and the teacher can send a homework reminder.')).toBeTruthy();
    expect(calls('homework_sent_list')).toBe(2);
  });
});

describe('AC 5: the new refusal text', () => {
  const E = en as Record<string, string>;
  const R = ru as Record<string, string>;
  const N = notes as Record<string, string>;
  // English shows the server's own message (ARU-111), which is the catalog's text; Russian comes from the catalog.
  const refused = {
    message: E['db.homework_reminder_checkers_only'],
    code: '42501',
    hint: 'sham:homework_reminder_checkers_only',
  };

  it('English and Russian, with a translator\'s note', () => {
    expect(E['db.homework_reminder_checkers_only']).toBe(
      'Only the course owner, its homework checkers and the teacher can send a homework reminder.',
    );
    expect(/[а-яё]/i.test(R['db.homework_reminder_checkers_only'])).toBe(true);
    expect(R['db.homework_reminder_checkers_only']).not.toBe(R['db.homework_reminder_not_allowed']);
    expect(N['db.homework_reminder_checkers_only']).toBeTruthy();
    expect(dbErrorMessage(refused, 'en')).toBe(E['db.homework_reminder_checkers_only']);
    expect(dbErrorMessage(refused, 'ru')).toBe(R['db.homework_reminder_checkers_only']);
  });

  it('the old key keeps its text in both catalogs (ARU-111: existing db.* texts are never reworded)', () => {
    expect(E['db.homework_reminder_not_allowed']).toBe(
      "Only the course owner, the teacher and mentors who aren't listeners of the course can send a homework reminder.",
    );
    expect(R['db.homework_reminder_not_allowed']).toMatch(/не являются слушателями курса/);
  });

  it('remindMissingHomework() turns it into a "refused" error with the catalog text', async () => {
    const rpc = jest.fn(async () => ({ data: null, error: refused }));
    const error = await remindMissingHomework('a-C', rpc).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HomeworkReminderError);
    expect((error as HomeworkReminderError).reason).toBe('refused');
    expect((error as HomeworkReminderError).message).toBe(E['db.homework_reminder_checkers_only']);
  });
});

describe('data: migration 0090', () => {
  const migration = fs.readFileSync('supabase/migrations/0090_homework_checkers_notifications.sql', 'utf8');
  const code = migration.replace(/--.*$/gm, '');

  it('raises the new key with the catalog\'s English text, and no longer the old one', () => {
    const E = en as Record<string, string>;
    expect(code).toContain(`'${E['db.homework_reminder_checkers_only']}'`);
    expect(code).toContain("hint = 'sham:homework_reminder_checkers_only'");
    expect(code).not.toContain('homework_reminder_not_allowed');
  });

  it('every sham: code it raises has English and Russian text', () => {
    const codes = [...new Set([...code.matchAll(/hint = 'sham:(\w+)'/g)].map((m) => m[1]))].sort();
    expect(codes).toEqual([
      'homework_reminder_checkers_only',
      'homework_reminder_nobody',
      'homework_reminder_not_completed',
      'homework_reminder_not_found',
      'homework_reminder_too_soon',
      'sign_in_again',
    ]);
    for (const c of codes) {
      expect([c, typeof (en as Record<string, string>)[`db.${c}`]]).toEqual([c, 'string']);
      expect([c, typeof (ru as Record<string, string>)[`db.${c}`]]).toEqual([c, 'string']);
    }
  });

  it('only replaces functions: no table, policy, trigger, grant to the app or cron change, and nothing is dropped', () => {
    const statements = code
      .replace(/\$\$[\s\S]*?\$\$/g, '$$body$$')
      .split(';')
      .map((s) => s.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    const kinds = statements.map((s) => s.split(' ').slice(0, 2).join(' ').toLowerCase());
    expect([...new Set(kinds)].sort()).toEqual(['create or', 'grant execute', 'revoke execute']);
    expect(statements.filter((s) => /^create or replace function/i.test(s)).map((s) => /function (\w+)/.exec(s)?.[1])).toEqual([
      'homework_submitted_recipient',
      'claim_daily_homework_reminders',
      'can_see_homework_sent',
      'remind_missing_homework',
      'homework_reminder_recipients',
    ]);
    // The three service-role functions are never granted to the app's roles.
    for (const fn of ['homework_submitted_recipient', 'claim_daily_homework_reminders', 'homework_reminder_recipients']) {
      expect(statements.filter((s) => s.toLowerCase().startsWith(`grant execute on function ${fn}`))).toEqual([
        expect.stringMatching(/to service_role$/),
      ]);
    }
  });

  it('the README names it and says no Edge Function needs redeploying', () => {
    const readme = fs.readFileSync('README.md', 'utf8');
    expect(readme).toContain('`0090_homework_checkers_notifications.sql` (ARU-224');
    expect(readme).toMatch(/0090_homework_checkers_notifications\.sql[\s\S]{0,1200}no Edge Function needs redeploying/);
  });
});
