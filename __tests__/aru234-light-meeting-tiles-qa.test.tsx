// QA ARU-234: lighter meeting tiles. Gaps in the dev's tests: the site name rules for the link pill (www., any host
// ending in zoom.us, an unreadable host → "Meeting link" that still opens), the pill only on upcoming / in-progress
// tiles (none on Homework check or history), a room stays plain text; white tiles with no status badge, the status
// read with the date (Russian: Идёт / Запланирована / Завершена / Отменена), grey canceled date; the grey homework
// block (no title, clock + deadline or "No deadline", "sent n of m", a 20 pt › and a link only for the teacher, the
// owner and the checkers, deadline only when the count didn't load, one element read with the title); ✓ / ✕ in the
// right group; green / grey history bars with "сдали n из m ›"; the Russian heading «ПРОВЕРКА ДЗ (n)».
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Linking, StyleSheet } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { linkSite } from '@/lib/meetings';
import { colors, formatDateTime } from '@/lib/theme';
import type { AssignmentSentCount, HomeworkAssignment, HomeworkChecker, Meeting, User } from '@/lib/types';

import { fakeStore, member, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('expo-localization', () => ({
  getLocales: jest.fn(() => [{ languageTag: 'en-GB', languageCode: 'en' }]),
}));

const HOUR = 3600_000;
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
const checked = { status: 'completed' as const, homeworkCheckedAt: at(-1), homeworkCheckedById: 'M' };
const ZOOM = 'https://us02web.zoom.us/j/123?pwd=abc';
// In progress (link), upcoming (www. link), homework check (link + homework), history completed (link + homework),
// history canceled (link), upcoming with a room.
const P = meeting({ id: 'P', startsAt: at(-0.5), location: ZOOM });
const F = meeting({ id: 'F', startsAt: at(5), location: 'https://www.Meet.Example.com/room' });
const C = meeting({ id: 'C', startsAt: at(-20), status: 'completed', location: ZOOM });
const K = meeting({ id: 'K', startsAt: at(-40), ...checked, location: ZOOM });
const X = meeting({ id: 'X', startsAt: at(-30), status: 'canceled', location: ZOOM });
const R = meeting({ id: 'R', startsAt: at(8), location: 'Room 12' });
const DUE = at(48);
const asg = (meetingId: string, dueAt?: string): HomeworkAssignment => ({
  id: `a-${meetingId}`,
  meetingId,
  courseId: 'A',
  title: 'Essay on fractions',
  description: '',
  createdById: 'M',
  createdAt: at(-19),
  dueAt,
});
const COUNTS: Record<string, AssignmentSentCount> = { 'a-C': { sent: 5, listeners: 8 }, 'a-K': { sent: 6, listeners: 8 } };
const CHECKERS: HomeworkChecker[] = [{ courseId: 'A', userId: 'M2' }];
const members = [member('A', 'S1'), member('A', 'M2')];

const show = async (who: keyof typeof users, over: Record<string, unknown> = {}, language: 'en' | 'ru' = 'en') => {
  const me: User = { ...users[who], language };
  setStore(
    fakeStore(who, {
      currentUser: me,
      courseMembers: members,
      meetings: [P, F, C, K, X, R],
      assignments: [asg('C', DUE), asg('K', DUE)],
      assignmentSentCounts: COUNTS,
      homeworkCheckers: CHECKERS,
      ...over,
    }),
  );
  await render(
    <LanguageProvider>
      <CourseDetailScreen />
    </LanguageProvider>,
  );
  await act(async () => {});
};
const inMeeting = (id: string) => within(screen.getByTestId(`meeting-${id}`));
const flat = (s: unknown) =>
  StyleSheet.flatten((typeof s === 'function' ? s({ pressed: false }) : s) as never) as unknown as Record<string, unknown>;
const textOf = (n: { props: { children?: unknown } }) => [n.props.children].flat().join('');

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('AC 5 / AC 7: the site name', () => {
  it.each([
    ['https://www.example.com/x', 'example.com'],
    ['https://WWW.Example.COM', 'example.com'],
    ['https://zoom.us/j/1', 'zoom.us'],
    ['https://us02web.zoom.us/j/1?pwd=x', 'zoom.us'],
    ['https://www.zoom.us/j/1', 'zoom.us'],
    ['http://meet.google.com/abc-defg-hij', 'meet.google.com'],
    ['https://teams.microsoft.com:443/l/meetup', 'teams.microsoft.com'],
    ['https://user:pw@host.example.org/path', 'host.example.org'],
    ['https://192.168.1.10:8080/room', '192.168.1.10'],
    ['  https://meet.example.com/x  ', 'meet.example.com'],
  ])('%s → %s', (url, site) => {
    expect(linkSite(url)).toBe(site);
  });

  it.each(['https://@/x', 'https://:8080/x', 'https://www.', 'https://./', 'Room 12', ''])('%j → no site (fallback)', (url) => {
    expect(linkSite(url)).toBeNull();
  });

  it('AC 7: a link whose host can\'t be read shows "Meeting link" and still opens the full link', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await show('S1', { meetings: [meeting({ id: 'B', location: 'https://@/weird' })] });
    const pill = screen.getByTestId('meeting-link-B');
    expect(pill.props.accessibilityLabel).toBe('Open meeting link: Meeting link');
    expect(within(pill).getByText('Meeting link')).toBeTruthy();
    await fireEvent.press(pill);
    expect(open).toHaveBeenCalledWith('https://@/weird');
  });

  it('AC 7 in Russian: «Ссылка на встречу»', async () => {
    await show('S1', { meetings: [meeting({ id: 'B', location: 'https://@/weird' })] }, 'ru');
    const pill = screen.getByTestId('meeting-link-B');
    expect(within(pill).getByText('Ссылка на встречу')).toBeTruthy();
    expect(pill.props.accessibilityLabel).toBe('Открыть ссылку на встречу: Ссылка на встречу');
  });
});

describe('AC 5 / AC 6 / AC 8 / AC 9: where the link pill shows', () => {
  it.each(['S1', 'M', 'T', 'N'] as const)(
    '%s: a pill with the site on the date row of in-progress and upcoming tiles only; the address is never shown',
    async (who) => {
      const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
      await show(who);
      const pill = (id: string) => inMeeting(id).getByTestId(`meeting-link-${id}`);
      expect(within(pill('P')).getByText('zoom.us')).toBeTruthy();
      expect(within(pill('F')).getByText('meet.example.com')).toBeTruthy();
      expect(within(pill('P')).getByTestId('icon-link-outline')).toBeTruthy();
      expect(pill('P').props.accessibilityRole).toBe('link');
      // On the date row: the pill and the date share a parent that wraps (AC 6).
      const row = screen.getByTestId('meeting-date-P').parent!;
      expect(within(row).getByTestId('meeting-link-P')).toBeTruthy();
      expect(flat(row.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
      expect(screen.queryByText(ZOOM)).toBeNull();
      expect(screen.queryByText(/us02web/)).toBeNull();
      // AC 9: none on Homework check or history, completed or canceled.
      for (const id of ['C', 'K', 'X']) {
        expect(screen.queryByTestId(`meeting-link-${id}`)).toBeNull();
        expect(inMeeting(id).queryByText(/zoom/)).toBeNull();
      }
      await fireEvent.press(pill('P'));
      expect(open).toHaveBeenCalledWith(ZOOM);
    },
  );

  it('AC 8: a room is plain muted text, no pill, on a current and a history tile', async () => {
    const KR = meeting({ id: 'KR', startsAt: at(-50), ...checked, location: 'Room 7' });
    await show('M', { meetings: [R, KR] });
    for (const [id, room] of [
      ['R', 'Room 12'],
      ['KR', 'Room 7'],
    ]) {
      const text = inMeeting(id).getByText(room);
      expect(text.props.accessibilityRole).toBeUndefined();
      expect(text.props.onPress).toBeUndefined();
      expect(flat(text.props.style).color).toBe(colors.muted);
      expect(screen.queryByTestId(`meeting-link-${id}`)).toBeNull();
    }
  });

  it('AC 9: the stored location is untouched, and the pill goes at once when the meeting is completed', async () => {
    const store = fakeStore('M', { courseMembers: members, meetings: [P] });
    setStore(store);
    const view = await render(<CourseDetailScreen />);
    expect(screen.getByTestId('meeting-link-P')).toBeTruthy();
    setStore(fakeStore('M', { courseMembers: members, meetings: [{ ...P, status: 'completed' }] }));
    await view.rerender(<CourseDetailScreen />);
    expect(screen.queryByTestId('meeting-link-P')).toBeNull();
    expect(store.updateMeeting).not.toHaveBeenCalled();
    expect(store.meetings[0].location).toBe(ZOOM);
  });
});

describe('AC 1 / AC 2 / AC 3: the tile and its date', () => {
  it('every tile is white with the 1 pt outline and no status badge; the date is 15 pt, not semibold', async () => {
    await show('T');
    for (const id of ['P', 'F', 'C', 'K', 'X', 'R']) {
      const s = flat(screen.getByTestId(`meeting-${id}`).props.style);
      expect(s).toMatchObject({ backgroundColor: colors.card, borderWidth: 1 });
      expect(screen.queryByTestId(`status-badge-${id}`)).toBeNull();
      const date = flat(screen.getByTestId(`meeting-date-${id}`).props.style);
      expect(date.fontSize).toBe(15);
      expect(date.fontFamily).not.toMatch(/SemiBold|Bold/);
    }
    for (const badge of ['In progress', 'Scheduled', 'Completed', 'Canceled']) expect(screen.queryByText(badge)).toBeNull();
  });

  it('a canceled date is grey; the others are in the text colour', async () => {
    await show('T');
    expect(flat(screen.getByTestId('meeting-date-X').props.style).color).toBe(colors.muted);
    for (const id of ['P', 'F', 'C', 'K']) expect(flat(screen.getByTestId(`meeting-date-${id}`).props.style).color).toBe(colors.text);
  });

  it('AC 3 in Russian: the date is read with «Идёт», «Запланирована», «Завершена» or «Отменена»', async () => {
    await show('T', {}, 'ru');
    const label = (id: string) => screen.getByTestId(`meeting-date-${id}`).props.accessibilityLabel;
    const when = (m: Meeting) => textOf(screen.getByTestId(`meeting-date-${m.id}`));
    expect(when(P)).toMatch(/[а-я]/);
    expect(label('P')).toBe(`${when(P)}, Идёт`);
    expect(label('F')).toBe(`${when(F)}, Запланирована`);
    expect(label('C')).toBe(`${when(C)}, Завершена`);
    expect(label('K')).toBe(`${when(K)}, Завершена`);
    expect(label('X')).toBe(`${when(X)}, Отменена`);
    for (const badge of ['Идёт', 'Запланирована', 'Завершена', 'Отменена']) expect(screen.queryByText(badge)).toBeNull();
  });
});

describe('AC 4: the Homework check heading', () => {
  it('«ПРОВЕРКА ДЗ (1)» in Russian, "HOMEWORK CHECK (1)" in English; the other headings unchanged', async () => {
    await show('T', {}, 'ru');
    expect(screen.getByText('ПРОВЕРКА ДЗ (1)')).toBeTruthy();
    expect(screen.queryByText(/ОЖИДАЮТ ПРОВЕРКИ/)).toBeNull();
    await show('T');
    expect(screen.getByText('HOMEWORK CHECK (1)')).toBeTruthy();
    expect(screen.getByText('IN PROGRESS (1)')).toBeTruthy();
    expect(screen.getByText('UPCOMING (2)')).toBeTruthy();
  });
});

describe('AC 10 – AC 13: the grey homework block', () => {
  it('a light grey, outlined, rounded block: clock + deadline, then "sent 5 of 8"; no title, prefix or paper icon', async () => {
    await show('S1');
    const block = screen.getByTestId('homework-sent-C');
    expect(flat(block.props.style)).toMatchObject({ backgroundColor: colors.bg, borderColor: colors.border });
    expect(flat(block.props.style).borderWidth).toBeGreaterThan(0);
    expect(flat(block.props.style).borderRadius).toBeGreaterThan(0);
    expect(within(block).getByTestId('icon-time-outline')).toBeTruthy();
    expect(textOf(within(block).getByTestId('assignment-due-C'))).toBe(formatDateTime(DUE));
    expect(within(block).getByText('sent 5 of 8')).toBeTruthy();
    const C_tile = inMeeting('C');
    expect(C_tile.queryByText(/Essay on fractions/)).toBeNull();
    expect(C_tile.queryByText(/Homework/)).toBeNull();
    expect(C_tile.queryByTestId('icon-document-text-outline')).toBeNull();
  });

  it.each(['T', 'M', 'M2'] as const)('AC 11: %s (teacher / owner / checker): the whole block is a link with a 20 pt ›', async (who) => {
    await show(who);
    const block = screen.getByTestId('homework-sent-C');
    expect(block.props.accessibilityRole).toBe('link');
    const chevron = within(block).getByTestId('icon-chevron-forward');
    expect(chevron.props.size).toBe(20);
    expect(flat(block.props.style).alignItems).toBe('center');
    await fireEvent.press(within(block).getByText('sent 5 of 8'));
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/courses/[id]/meetings/[meetingId]/homework-sent',
      params: { id: 'A', meetingId: 'C' },
    });
  });

  it.each(['S1', 'N'] as const)('AC 11: %s: no ›, no link role, a tap does nothing', async (who) => {
    await show(who);
    const block = screen.getByTestId('homework-sent-C');
    expect(block.props.accessibilityRole).toBeUndefined();
    expect(within(block).queryByTestId('icon-chevron-forward')).toBeNull();
    await fireEvent.press(block);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('AC 10 / AC 13: no deadline reads "No deadline"; the label says so', async () => {
    await show('S1', { assignments: [asg('C')] });
    const block = screen.getByTestId('homework-sent-C');
    expect(textOf(within(block).getByTestId('assignment-due-C'))).toBe('No deadline');
    expect(block.props.accessibilityLabel).toBe('Homework «Essay on fractions», due no deadline, sent 5 of 8');
  });

  it('AC 12: the count didn\'t load → only the deadline, never a count; the teacher still gets the link', async () => {
    await show('T', { assignmentSentCounts: {} });
    const wrap = screen.getByTestId('assignment-C');
    expect(within(wrap).queryByText(/sent/)).toBeNull();
    expect(textOf(within(wrap).getByTestId('assignment-due-C'))).toBe(formatDateTime(DUE));
    const link = within(wrap).getByRole('link');
    expect(link.props.accessibilityLabel).toBe(`Homework «Essay on fractions», due ${formatDateTime(DUE)}`);
    expect(screen.queryByTestId('homework-sent-K')).toBeNull();
  });

  it('AC 13 in Russian: one element «Домашнее задание «…», срок сдачи …, отправили 5 из 8»; the block shows «сдали 5 из 8»', async () => {
    await show('S1', {}, 'ru');
    const block = screen.getByTestId('homework-sent-C');
    const when = textOf(within(block).getByTestId('assignment-due-C'));
    expect(when).toMatch(/[а-я]/);
    expect(block.props.accessible).toBe(true);
    expect(block.props.accessibilityLabel).toBe(`Домашнее задание «Essay on fractions», срок сдачи ${when}, отправили 5 из 8`);
    expect(within(block).getByText('сдали 5 из 8')).toBeTruthy();
  });

  it('AC 10 in Russian: «Без срока»', async () => {
    await show('S1', { assignments: [asg('C')] }, 'ru');
    expect(textOf(screen.getByTestId('assignment-due-C'))).toBe('Без срока');
  });

  it('edge: no homework, no block', async () => {
    await show('T', { assignments: [] });
    expect(screen.queryByTestId('assignment-C')).toBeNull();
    expect(screen.queryByTestId('homework-sent-C')).toBeNull();
  });
});

describe('AC 14: ✓ / ✕ in the right group', () => {
  const right = (id: string) =>
    within(screen.getByTestId(`actions-right-${id}`))
      .getAllByRole('button')
      .map((b) => b.props.accessibilityLabel);

  it('in progress: ✓ then ✕ on the right; Homework check: ✓ on the right; the other pills on the left', async () => {
    await show('T');
    expect(right('P')).toEqual(['Mark completed', 'Cancel meeting']);
    expect(right('C')).toEqual(['Mark homework checked']);
    expect(right('F')).toEqual(['Cancel meeting']);
    expect(flat(screen.getByTestId('actions-right-P').props.style).marginLeft).toBe('auto');
    // The right group is the footer's last child; Edit meeting stays on the left.
    const footer = screen.getByTestId('actions-F');
    const kids = footer.children.filter((c) => typeof c !== 'string') as { props: { testID?: string } }[];
    expect(kids[kids.length - 1].props.testID).toBe('actions-right-F');
    expect(within(screen.getByTestId('actions-right-F')).queryByRole('button', { name: 'Edit meeting' })).toBeNull();
    expect(within(footer).getByRole('button', { name: 'Edit meeting' })).toBeTruthy();
  });

  // ARU-235 AC 1 / AC 2: a listener's right group holds only the attendance ✓ / ✕ on started meetings; none before
  // the start.
  it('a listener has no status ✓ / ✕: only the attendance answer on started meetings, no right group before the start', async () => {
    await show('S1');
    for (const id of ['P', 'C']) {
      const right = within(screen.getByTestId(`actions-right-${id}`));
      expect(right.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['I attended', "I didn't attend"]);
    }
    expect(screen.queryByTestId('actions-right-F')).toBeNull();
  });
});

describe('AC 15: the history card', () => {
  it('green bar for completed, #9CA3AF for canceled; the current bars are unchanged', async () => {
    await show('T');
    const bar = (id: string) => flat(screen.getByTestId(`meeting-${id}`).props.style).borderLeftColor;
    expect(bar('K')).toBe(colors.success);
    expect(bar('X')).toBe('#9CA3AF');
    expect(bar('P')).toBe(colors.success);
    expect(bar('F')).toBe(colors.primary);
    expect(bar('C')).toBe(colors.primary);
  });

  it('teacher: «сдали 6 из 8 ›» under the date, a link to Homework sent', async () => {
    await show('T', {}, 'ru');
    const line = screen.getByTestId('homework-sent-K');
    expect(within(line).getByText('сдали 6 из 8')).toBeTruthy();
    expect(within(line).getByTestId('icon-chevron-forward')).toBeTruthy();
    expect(line.props.accessibilityRole).toBe('link');
    expect(line.props.accessibilityLabel).toBe('Домашнее задание отправили 6 из 8 слушателей');
    await fireEvent.press(line);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/courses/[id]/meetings/[meetingId]/homework-sent',
      params: { id: 'A', meetingId: 'K' },
    });
  });

  it('a listener: "sent 6 of 8" with no › and no link; a canceled meeting has no block and no line', async () => {
    await show('S1');
    const line = screen.getByTestId('homework-sent-K');
    expect(within(line).getByText('sent 6 of 8')).toBeTruthy();
    expect(within(line).queryByTestId('icon-chevron-forward')).toBeNull();
    expect(line.props.accessibilityRole).toBeUndefined();
    expect(screen.queryByTestId('assignment-K')).toBeNull();
    expect(screen.queryByTestId('homework-sent-X')).toBeNull();
    expect(screen.queryByTestId('assignment-X')).toBeNull();
  });
});
