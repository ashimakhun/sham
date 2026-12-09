// ARU-193: the "Homework sent: x of y" line opens a Homework sent screen for the teacher, the owner and non-listener
// mentors: who didn't send and who did, one "Remind" button (ARU-267: before, "Remind all who didn't send (n)"), at most once every 24 hours.
// The screen talks to a fake Supabase rpc(); the store is the usual fake.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import HomeworkSentScreen from '@/app/courses/[id]/meetings/[meetingId]/homework-sent';
import { translate } from '@/i18n';
import {
  HomeworkReminderError,
  loadHomeworkSent,
  reminderSentText,
  remindMissingHomework,
  splitListeners,
} from '@/lib/homeworkSent';
import type { AssignmentSentCount, HomeworkAssignment, Meeting } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { expoRouter, params, refocus, setStore } from './helpers/mocks';

type RpcAnswer = { data: unknown; error: null | { message: string; code?: string; hint?: string } };
const mockRpc = jest.fn<Promise<RpcAnswer>, [string, Record<string, unknown>]>();
const mockConfirm = jest.fn<Promise<boolean>, [string, string, string]>();

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: (fn: string, args: Record<string, unknown>) => mockRpc(fn, args) } }));
// The real Button, remembering the reminder button's handler so a test can tap it a second time mid-send.
const mockRemindButton: { onPress?: () => void } = {};
jest.mock('@/components/ui', () => {
  const actual = jest.requireActual('@/components/ui');
  return {
    ...actual,
    Button: (props: { testID?: string; onPress?: () => void }) => {
      if (props.testID === 'homework-sent-remind') mockRemindButton.onPress = props.onPress;
      return actual.Button(props);
    },
  };
});
jest.mock('@/lib/confirm', () => ({
  confirmAction: (title: string, message: string, confirmText: string) => mockConfirm(title, message, confirmText),
}));

const HOUR = 60 * 60 * 1000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const meeting = (over: Partial<Meeting> & { id: string }): Meeting => ({
  courseId: 'A',
  startsAt: at(24),
  topic: 'Meeting',
  status: 'scheduled',
  createdById: 'M',
  createdAt: at(-100),
  ...over,
});
// Awaiting check, history (checked), completed without homework, scheduled.
const C = meeting({ id: 'C', startsAt: at(-20), status: 'completed' });
const K = meeting({ id: 'K', startsAt: at(-40), status: 'completed', homeworkCheckedAt: at(-30), homeworkCheckedById: 'M' });
const KN = meeting({ id: 'KN', startsAt: at(-60), status: 'completed', homeworkCheckedAt: at(-50), homeworkCheckedById: 'M' });
const F = meeting({ id: 'F', startsAt: at(5) });
const asg = (meetingId: string): HomeworkAssignment => ({
  id: `a-${meetingId}`,
  meetingId,
  courseId: 'A',
  title: 'Essay on fractions',
  description: '',
  createdById: 'M',
  createdAt: at(-19),
  dueAt: at(48),
});
const assignments = [asg('C'), asg('K')];
const counts: Record<string, AssignmentSentCount> = { 'a-C': { sent: 5, listeners: 8 }, 'a-K': { sent: 0, listeners: 8 } };
// S1 is a student listener; M2 a mentor who listens to the course. M owns A, T is the teacher, N a mentor outside it.
const members = [member('A', 'S1'), member('A', 'M2')];
const storeFor = (who: string, over: Record<string, unknown> = {}) =>
  fakeStore(who, { courseMembers: members, meetings: [C, K, KN, F], assignments, assignmentSentCounts: counts, ...over });

// 8 listeners, 5 sent: the rows homework_sent_list() returns (sorted by name by the server).
const row = (id: string, name: string, sent: boolean) => ({ user_id: id, full_name: name, sent });
const LIST = [
  row('u1', 'Ada', true),
  row('u2', 'Bob', false),
  row('u3', 'Cy', true),
  row('u4', 'Dee', true),
  row('u5', 'Eve', false),
  row('u6', 'Fay', true),
  row('u7', 'Gus', true),
  row('u8', 'Zed Whose-Name-Is-Very-Long-And-Must-Wrap-Instead-Of-Being-Cut-Off', false),
];
const NO_REMINDER = [{ sent_at: null, next_at: null, can_remind: true }];
const sentReminder = (sentAt: Date) => [
  { sent_at: sentAt.toISOString(), next_at: new Date(sentAt.getTime() + 24 * HOUR).toISOString(), can_remind: false },
];

/** What the fake database answers; a test changes it between loads. */
const db = {
  list: LIST as unknown[],
  status: NO_REMINDER as unknown[],
  listError: null as RpcAnswer['error'],
  remind: { data: 3, error: null } as RpcAnswer,
};
const calls = (fn: string) => mockRpc.mock.calls.filter(([name]) => name === fn);

const showScreen = async (who: string, meetingId = 'C', over: Record<string, unknown> = {}) => {
  setStore(storeFor(who, over));
  params.id = 'A';
  params.meetingId = meetingId;
  await render(<HomeworkSentScreen />);
};
const names = (testID: string) =>
  within(screen.getByTestId(testID))
    .getAllByText(/^(?!Remind$)[A-Z][a-z]+( Whose.*)?$/) // ARU-267: the button now reads just "Remind"
    .map((n) => String(n.props.children));

beforeEach(() => {
  jest.clearAllMocks();
  db.list = LIST;
  db.status = NO_REMINDER;
  db.listError = null;
  db.remind = { data: 3, error: null };
  mockConfirm.mockResolvedValue(true);
  mockRpc.mockImplementation(async (fn) => {
    if (fn === 'homework_sent_list') return db.listError ? { data: null, error: db.listError } : { data: db.list, error: null };
    if (fn === 'homework_reminder_status') return { data: db.status, error: null };
    if (fn === 'remind_missing_homework') return db.remind;
    return { data: null, error: { message: `unexpected ${fn}`, code: 'X' } };
  });
});

describe('AC 1: the line on the tile', () => {
  const showCourse = async (who: string) => {
    setStore(storeFor(who));
    params.id = 'A';
    await render(<CourseDetailScreen />);
  };

  // ARU-224: a mentor outside the course (N) no longer gets the link; that case moved to aru224-homework-checkers-part-2.
  it.each(['T', 'M'] as const)('%s (teacher / owner): a link that keeps the count as its label', async (who) => {
    await showCourse(who);
    const line = screen.getByTestId('homework-sent-C');
    expect(line.props.accessibilityRole).toBe('link');
    // ARU-234 AC 13: the awaiting tile's homework block keeps the count in its label (read with the title and deadline).
    expect(line.props.accessibilityLabel).toMatch(/^Homework «Essay on fractions», due .+, sent 5 of 8$/);
    expect(within(line).getByText('sent 5 of 8')).toBeTruthy();
    expect(within(line).getByTestId('icon-chevron-forward')).toBeTruthy();
    fireEvent.press(line);
    expect(expoRouter.router.push).toHaveBeenCalledWith({
      pathname: '/courses/[id]/meetings/[meetingId]/homework-sent',
      params: { id: 'A', meetingId: 'C' },
    });
  });

  it('a MEETING HISTORY tile opens the list too', async () => {
    await showCourse('M');
    fireEvent.press(screen.getByTestId('homework-sent-K'));
    expect(expoRouter.router.push).toHaveBeenCalledWith({
      pathname: '/courses/[id]/meetings/[meetingId]/homework-sent',
      params: { id: 'A', meetingId: 'K' },
    });
  });

  it.each(['S1', 'M2'] as const)('%s (a listener): plain text as before, no link role, a tap does nothing', async (who) => {
    await showCourse(who);
    const line = screen.getByTestId('homework-sent-C');
    expect(line.props.accessible).toBe(true);
    expect(line.props.accessibilityLabel).toMatch(/^Homework «Essay on fractions», due .+, sent 5 of 8$/);
    expect(line.props.accessibilityRole).toBeUndefined();
    expect(line.props.onPress).toBeUndefined();
    expect(within(line).queryByTestId('icon-chevron-forward')).toBeNull();
    fireEvent.press(line);
    expect(expoRouter.router.push).not.toHaveBeenCalled();
  });

  it('no line on a scheduled meeting or a completed one without homework', async () => {
    await showCourse('M');
    expect(screen.queryByTestId('homework-sent-F')).toBeNull();
    expect(screen.queryByTestId('homework-sent-KN')).toBeNull();
  });
});

describe('AC 2 / AC 3: the lists', () => {
  it('the homework title, Didn\'t send (3) first, then Sent (5), each by name; the numbers are the tile\'s', async () => {
    await showScreen('M');
    expect(await screen.findByText("Didn't send (3)")).toBeTruthy();
    expect(screen.getByText('Sent (5)')).toBeTruthy();
    expect(screen.getByText('Essay on fractions')).toBeTruthy();
    expect(names('homework-sent-missing')).toEqual(['Bob', 'Eve', expect.stringMatching(/^Zed/)]);
    expect(names('homework-sent-sent')).toEqual(['Ada', 'Cy', 'Dee', 'Fay', 'Gus']);
    expect(3 + 5).toBe(counts['a-C'].listeners);
    expect(calls('homework_sent_list')).toEqual([['homework_sent_list', { assignment: 'a-C' }]]);
  });

  it('a long name wraps: it is never cut to one line', async () => {
    await showScreen('M');
    const long = await screen.findByText(/^Zed Whose/);
    expect(long.props.numberOfLines).toBeUndefined();
  });

  it('reloads when the screen gets focus again, not while it stays open', async () => {
    await showScreen('T');
    await screen.findByText("Didn't send (3)");
    db.list = LIST.map((r) => (r.user_id === 'u2' ? { ...r, sent: true } : r));
    expect(screen.getByText("Didn't send (3)")).toBeTruthy();
    await refocus();
    expect(await screen.findByText("Didn't send (2)")).toBeTruthy();
    expect(screen.getByText('Sent (6)')).toBeTruthy();
  });

  it('splitListeners sorts each list by name', () => {
    const { missing, sent } = splitListeners([
      { userId: '2', name: 'Bob', sent: false },
      { userId: '1', name: 'Ada', sent: false },
      { userId: '3', name: 'Cy', sent: true },
    ]);
    expect(missing.map((l) => l.name)).toEqual(['Ada', 'Bob']);
    expect(sent.map((l) => l.name)).toEqual(['Cy']);
  });
});

describe('AC 4: empty states', () => {
  it('everyone sent: the text, and no reminder button', async () => {
    db.list = LIST.map((r) => ({ ...r, sent: true }));
    await showScreen('M');
    expect(await screen.findByText('Everyone has sent their homework.')).toBeTruthy();
    expect(screen.getByText("Didn't send (0)")).toBeTruthy();
    expect(screen.getByText('Sent (8)')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-remind')).toBeNull();
  });

  it('no listeners: one text, no lists, no button', async () => {
    db.list = [];
    await showScreen('M');
    expect(await screen.findByText('This course has no listeners yet.')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-missing')).toBeNull();
    expect(screen.queryByTestId('homework-sent-sent')).toBeNull();
    expect(screen.queryByTestId('homework-sent-remind')).toBeNull();
  });
});

describe('AC 5: remind everyone who didn\'t send', () => {
  it('the button reads "Remind" (ARU-267), asks to confirm with the number, sends, reloads and shows when it was sent', async () => {
    await showScreen('M'); // ARU-224: the owner (before: N, a mentor outside the course)
    const button = await screen.findByTestId('homework-sent-remind');
    expect(within(button).getByText('Remind')).toBeTruthy();
    // The server records the reminder; the reload after sending then finds it.
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'remind_missing_homework') {
        db.status = sentReminder(new Date());
        return { data: 3, error: null };
      }
      if (fn === 'homework_sent_list') return { data: db.list, error: null };
      return { data: db.status, error: null };
    });
    await fireEvent.press(button);
    expect(mockConfirm).toHaveBeenCalledWith('Send a reminder to 3 listeners?', expect.any(String), 'Send reminder');
    expect(calls('remind_missing_homework')).toEqual([['remind_missing_homework', { assignment: 'a-C' }]]);
    const line = await screen.findByTestId('homework-sent-reminder');
    expect(String(line.props.children)).toMatch(/^Reminder sent at \d\d:\d\d · next one possible at \d\d:\d\d tomorrow$/);
    expect(screen.queryByTestId('homework-sent-remind')).toBeNull();
  });

  it('after sending, the screen reloads by itself', async () => {
    await showScreen('M');
    const button = await screen.findByTestId('homework-sent-remind');
    const before = calls('homework_sent_list').length;
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'remind_missing_homework') {
        db.status = sentReminder(new Date());
        return { data: 3, error: null };
      }
      if (fn === 'homework_sent_list') return { data: db.list, error: null };
      return { data: db.status, error: null };
    });
    await fireEvent.press(button);
    expect(await screen.findByTestId('homework-sent-reminder')).toBeTruthy();
    expect(calls('homework_sent_list').length).toBe(before + 1);
  });

  it('Cancel sends nothing', async () => {
    mockConfirm.mockResolvedValue(false);
    await showScreen('M');
    await fireEvent.press(await screen.findByTestId('homework-sent-remind'));
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(calls('remind_missing_homework')).toEqual([]);
    expect(screen.getByTestId('homework-sent-remind')).toBeTruthy();
  });

  it('a double tap sends one reminder', async () => {
    await showScreen('M');
    const button = await screen.findByTestId('homework-sent-remind');
    // The second tap lands while the first one is still at its confirmation.
    mockConfirm.mockImplementation(async () => {
      mockRemindButton.onPress?.();
      return true;
    });
    await fireEvent.press(button);
    expect(mockConfirm).toHaveBeenCalledTimes(1);
    expect(calls('remind_missing_homework')).toHaveLength(1);
  });

  it('the confirmation names 1 listener in the singular', async () => {
    db.list = LIST.map((r) => ({ ...r, sent: r.user_id !== 'u2' }));
    await showScreen('M');
    await fireEvent.press(await screen.findByTestId('homework-sent-remind'));
    expect(mockConfirm).toHaveBeenCalledWith('Send a reminder to 1 listener?', expect.any(String), 'Send reminder');
  });
});

describe('AC 6: once a day', () => {
  it('within 24 hours the button is replaced by the text, for any allowed user', async () => {
    db.status = sentReminder(new Date(Date.now() - 5 * 60 * 1000));
    await showScreen('T');
    expect(await screen.findByTestId('homework-sent-reminder')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-remind')).toBeNull();
    expect(screen.getByText("Didn't send (3)")).toBeTruthy();
  });

  it('after 24 hours the button is back with the new number', async () => {
    db.status = [{ sent_at: at(-25), next_at: at(-1), can_remind: true }];
    db.list = LIST.map((r) => (r.user_id === 'u2' ? { ...r, sent: true } : r));
    await showScreen('M');
    const button = await screen.findByTestId('homework-sent-remind');
    expect(within(button).getByText('Remind')).toBeTruthy(); // ARU-267: the number is in the confirmation now
    expect(screen.queryByTestId('homework-sent-reminder')).toBeNull();
    await fireEvent.press(button);
    expect(mockConfirm).toHaveBeenCalledWith('Send a reminder to 2 listeners?', expect.any(String), 'Send reminder');
  });

  // 14:05 on 27 Nov 2026 in Almaty (UTC+5) is 09:05 UTC.
  const sent = { sentAt: '2026-11-27T09:05:00.000Z', nextAt: '2026-11-28T09:05:00.000Z', canRemind: false };
  const TZ = 'Asia/Almaty';

  it('sent today: "Reminder sent at 14:05 · next one possible at 14:05 tomorrow", in the viewer\'s time zone', () => {
    const now = new Date('2026-11-27T10:00:00.000Z');
    expect(reminderSentText('en', sent, now, TZ)).toBe('Reminder sent at 14:05 · next one possible at 14:05 tomorrow');
    expect(reminderSentText('ru', sent, now, TZ)).toBe('Напоминание отправлено в 14:05 · следующее можно отправить завтра в 14:05');
    // The same moment in another zone shows that zone's time.
    expect(reminderSentText('en', sent, now, 'UTC')).toBe('Reminder sent at 09:05 · next one possible at 09:05 tomorrow');
  });

  it('sent on an earlier day: the date is shown, and the next one is today', () => {
    // 13:00 on 28 Nov in Almaty.
    const now = new Date('2026-11-28T08:00:00.000Z');
    expect(reminderSentText('en', sent, now, TZ)).toBe('Reminder sent on 27 Nov at 14:05 · next one possible today at 14:05');
    expect(reminderSentText('ru', sent, now, TZ)).toBe(
      'Напоминание отправлено 27 ноября в 14:05 · следующее можно отправить сегодня в 14:05',
    );
  });

  it('no reminder yet: no text', () => {
    expect(reminderSentText('en', { canRemind: true })).toBeNull();
  });
});

describe('AC 10: who may open the screen', () => {
  it.each(['S1', 'M2'] as const)('%s (a listener) sees the refusal and nothing is asked from the server', async (who) => {
    await showScreen(who);
    expect(screen.getByText(/^Only the course owner, its homework checkers and the teacher/)).toBeTruthy(); // ARU-224
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('a meeting without homework, or one that is not completed: not found', async () => {
    await showScreen('M', 'KN');
    expect(screen.getByText('Meeting not found')).toBeTruthy();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('the server giving no rows (not allowed there) shows no names and no button', async () => {
    db.list = [];
    db.status = [];
    await showScreen('M'); // ARU-224: the owner (before: N, a mentor outside the course)
    expect(await screen.findByText('This course has no listeners yet.')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-remind')).toBeNull();
  });
});

describe('AC 11: failures', () => {
  it('the list can\'t load: "Could not load. Please try again." with a retry that works', async () => {
    db.listError = { message: 'TypeError: Network request failed' };
    await showScreen('M');
    expect(await screen.findByText('Could not load. Please try again.')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-missing')).toBeNull();
    db.listError = null;
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText("Didn't send (3)")).toBeTruthy();
    expect(screen.queryByText('Could not load. Please try again.')).toBeNull();
  });

  it('sending fails offline: the red message, the button stays, nothing reloads as sent', async () => {
    db.remind = { data: null, error: { message: 'TypeError: Network request failed' } };
    await showScreen('M');
    await fireEvent.press(await screen.findByTestId('homework-sent-remind'));
    expect(await screen.findByText("Couldn't send the reminder. Check your connection and try again.")).toBeTruthy();
    expect(screen.getByTestId('homework-sent-remind')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-reminder')).toBeNull();
  });

  it('refused because someone else just sent one: the screen reloads and shows the sent text, no error', async () => {
    await showScreen('M');
    const button = await screen.findByTestId('homework-sent-remind');
    mockRpc.mockImplementation(async (fn) => {
      if (fn === 'remind_missing_homework') {
        db.status = sentReminder(new Date());
        return {
          data: null,
          error: { message: 'A reminder was already sent for this homework in the last 24 hours.', code: '55000', hint: 'sham:homework_reminder_too_soon' },
        };
      }
      if (fn === 'homework_sent_list') return { data: db.list, error: null };
      return { data: db.status, error: null };
    });
    await fireEvent.press(button);
    expect(await screen.findByTestId('homework-sent-reminder')).toBeTruthy();
    expect(screen.queryByTestId('homework-sent-remind')).toBeNull();
    expect(screen.queryByText(/already sent/)).toBeNull();
    expect(screen.queryByText(/Couldn't send/)).toBeNull();
  });
});

describe('the data calls', () => {
  const rpcOf = (answers: Record<string, RpcAnswer>) => async (fn: string) => answers[fn];

  it('loadHomeworkSent maps the rows and the status', async () => {
    const data = await loadHomeworkSent(
      'a1',
      rpcOf({
        homework_sent_list: { data: [row('u1', 'Ada', true), row('u2', 'Bob', false)], error: null },
        homework_reminder_status: { data: [{ sent_at: 'x', next_at: 'y', can_remind: false }], error: null },
      }),
    );
    expect(data).toEqual({
      listeners: [
        { userId: 'u1', name: 'Ada', sent: true },
        { userId: 'u2', name: 'Bob', sent: false },
      ],
      reminder: { sentAt: 'x', nextAt: 'y', canRemind: false },
    });
  });

  it('loadHomeworkSent throws when either call fails', async () => {
    await expect(
      loadHomeworkSent(
        'a1',
        rpcOf({
          homework_sent_list: { data: [], error: null },
          homework_reminder_status: { data: null, error: { message: 'boom', code: 'XX000' } },
        }),
      ),
    ).rejects.toThrow('boom');
  });

  it('remindMissingHomework returns the server\'s count', async () => {
    await expect(remindMissingHomework('a1', rpcOf({ remind_missing_homework: { data: 4, error: null } }))).resolves.toBe(4);
  });

  it.each([
    ['no code and no hint (never reached the database)', { message: 'Failed to fetch' }, 'offline'],
    ['too soon', { message: 'x', code: '55000', hint: 'sham:homework_reminder_too_soon' }, 'stale'],
    ['nobody missing any more', { message: 'x', code: '55000', hint: 'sham:homework_reminder_nobody' }, 'stale'],
    ['not allowed', { message: 'Only…', code: '42501', hint: 'sham:homework_reminder_not_allowed' }, 'refused'],
  ] as const)('remindMissingHomework: %s → %s', async (_n, error, reason) => {
    const failure = await remindMissingHomework('a1', rpcOf({ remind_missing_homework: { data: null, error } })).catch((e) => e);
    expect(failure).toBeInstanceOf(HomeworkReminderError);
    expect((failure as HomeworkReminderError).reason).toBe(reason);
  });

  it('a call that throws counts as offline', async () => {
    const failure = await remindMissingHomework('a1', async () => {
      throw new Error('network');
    }).catch((e) => e);
    expect((failure as HomeworkReminderError).reason).toBe('offline');
  });
});

describe('Russian texts', () => {
  it('the screen, the button, the confirmation and the errors', () => {
    expect(translate('ru', 'homeworkSent.title')).toBe('Кто отправил задание');
    expect(translate('ru', 'homeworkSent.didntSend', { n: 3 })).toBe('Не отправили (3)');
    expect(translate('ru', 'homeworkSent.sent', { n: 5 })).toBe('Отправили (5)');
    expect(translate('ru', 'homeworkSent.remindAll')).toBe('Напомнить') // ARU-267;
    expect(translate('ru', 'homeworkSent.confirmTitle', { count: 1 })).toBe('Отправить напоминание 1 слушателю?');
    expect(translate('ru', 'homeworkSent.confirmTitle', { count: 3 })).toBe('Отправить напоминание 3 слушателям?');
    expect(translate('ru', 'homeworkSent.everyoneSent')).toBe('Все отправили домашнее задание.');
    expect(translate('ru', 'homeworkSent.noListeners')).toBe('В этом курсе пока нет слушателей.');
    expect(translate('ru', 'homeworkSent.sendFailed')).toBe(
      'Не удалось отправить напоминание. Проверьте подключение и попробуйте ещё раз.',
    );
    expect(translate('ru', 'db.homework_reminder_too_soon')).toBe('Напоминание по этому заданию уже отправляли за последние 24 часа.');
  });
});
