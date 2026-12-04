// ARU-88: each meeting on course details is its own tile with a coloured left bar, the topic first, a badge that
// reads "In progress" once a Scheduled meeting has started, uppercase group headings with counts, and the actions as
// pills in a footer (red ones last). Course A owned by mentor M; S1 a student listener of A; teacher T.
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { StyleSheet } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import { meetingAccent, meetingBadge } from '@/lib/meetings';
import { colors, formatDateTime } from '@/lib/theme';
import type { Meeting } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';
import { font } from '@/lib/fonts';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const HOUR = 60 * 60 * 1000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const meeting = (over: Partial<Meeting> & { id: string }): Meeting => ({
  courseId: 'A',
  startsAt: at(24),
  topic: `Topic ${over.id}`,
  status: 'scheduled',
  createdById: 'M',
  createdAt: at(-100),
  ...over,
});
const P = meeting({ id: 'P', startsAt: at(-1), topic: 'Started' });
const F = meeting({ id: 'F', startsAt: at(5), topic: 'Future' });
const C = meeting({ id: 'C', startsAt: at(-20), status: 'completed', topic: 'Done lesson' });
const K = meeting({ id: 'K', startsAt: at(-40), status: 'completed', topic: 'Checked', homeworkCheckedAt: at(-30), homeworkCheckedById: 'T' });
const X = meeting({ id: 'X', startsAt: at(-10), status: 'canceled', topic: 'Dropped' });
const all = [P, F, C, K, X];
const members = [member('A', 'S1')];

const flat = (s: unknown) => StyleSheet.flatten((typeof s === 'function' ? s({ pressed: false }) : s) as never);
const tileStyle = (id: string) => flat(screen.getByTestId(`meeting-${id}`).props.style);
const inMeeting = (id: string) => within(screen.getByTestId(`meeting-${id}`));
const headings = () => screen.getAllByRole('header').map((h) => [h.props.children].flat().join(''));
type Node = { props: Record<string, unknown>; children?: (Node | string)[] | null };
const texts = (n: Node | string): string[] =>
  typeof n === 'string' ? [n] : (n.children ?? []).flatMap((c) => texts(c as Node | string));
/** The footer's items in order: each pill's label (buttons and links) or its text (the "You attended" chip). */
// ARU-234 AC 14: ✓ / ✕ sit in a right-hand group (`actions-right-<id>`); its pills are listed in place, after the left ones.
const footerItems = (id: string): string[] =>
  (screen.getByTestId(`actions-${id}`) as unknown as Node).children!.flatMap((c) =>
    typeof c === 'string'
      ? [c]
      : c.props.testID === `actions-right-${id}`
        ? c.children!.map((r) => (typeof r === 'string' ? r : ((r.props.accessibilityLabel as string) ?? texts(r).join(''))))
        : [(c.props.accessibilityLabel as string) ?? texts(c).join('')],
  );
const rightItems = (id: string) =>
  within(screen.getByTestId(`actions-right-${id}`)).getAllByRole('button').map((b) => b.props.accessibilityLabel);

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('meetingBadge (AC 3, AC 11)', () => {
  const now = Date.now();
  it('a started Scheduled meeting reads In progress in success colours', () => {
    expect(meetingBadge(P, now)).toEqual({ label: 'In progress', bg: colors.successSoft, fg: colors.success });
  });
  it('a future Scheduled meeting reads Scheduled', () => {
    expect(meetingBadge(F, now)).toEqual({ label: 'Scheduled', bg: colors.primarySoft, fg: colors.primary });
  });
  it('the start time itself counts as started', () => {
    expect(meetingBadge({ status: 'scheduled', startsAt: new Date(now).toISOString() }, now).label).toBe('In progress');
  });
  it('Completed and Canceled keep their labels, even in the future', () => {
    expect(meetingBadge(C, now).label).toBe('Completed');
    expect(meetingBadge({ ...X, startsAt: at(5) }, now).label).toBe('Canceled');
  });
});

describe('tiles (AC 1, AC 2, AC 4, AC 8)', () => {
  it('every meeting, current or history, is its own outlined tile with a left bar in its group colour', async () => {
    setStore(fakeStore('T', { courseMembers: members, meetings: all }));
    await render(<CourseDetailScreen />);
    for (const id of ['P', 'F', 'C', 'K', 'X'])
      expect(tileStyle(id)).toMatchObject({
        backgroundColor: colors.card, // ARU-234 AC 1: white tiles
        borderRadius: 12,
        borderWidth: 1,
        borderColor: colors.border,
        borderLeftWidth: 4,
        padding: 12,
      });
    expect(tileStyle('P').borderLeftColor).toBe(colors.success);
    expect(tileStyle('F').borderLeftColor).toBe(colors.primary);
    expect(tileStyle('C').borderLeftColor).toBe(colors.primary); // ARU-126 AC 3: the theme colour (was amber)
    // ARU-234 AC 15: history bars follow the status: green for completed, grey for canceled.
    expect(tileStyle('K').borderLeftColor).toBe(colors.success);
    expect(tileStyle('X').borderLeftColor).toBe('#9CA3AF');
    expect(meetingAccent).toEqual({ inProgress: colors.success, upcoming: colors.primary, awaitingCheck: colors.primary, history: colors.border });
    // History tiles are inside MEETING HISTORY (same tile there).
    expect(within(screen.getByTestId('meeting-history')).getByTestId('meeting-K')).toBeTruthy();
  });

  it('ARU-129 AC 4 / ARU-234 AC 2–3: the date and time is the title (15 pt, regular), read with its status, no badge, Rescheduled on its own grey line', async () => {
    const R = { ...F, rescheduledAt: at(-2) };
    setStore(fakeStore('S1', { courseMembers: members, meetings: [P, R] }));
    await render(<CourseDetailScreen />);
    const tile = screen.getByTestId('meeting-F') as unknown as Node;
    const when = formatDateTime(F.startsAt);
    expect(texts(tile).slice(0, 2)).toEqual([when, 'Rescheduled']);
    // The date and time appears once: the title, no separate date line; the old topic isn't shown.
    expect(inMeeting('F').getAllByText(new RegExp(when.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toHaveLength(1);
    expect(inMeeting('F').queryByText('Future')).toBeNull();
    const title = inMeeting('F').getByText(when);
    // A long localized date wraps instead of being cut.
    expect(title.props.numberOfLines).toBeUndefined();
    expect(flat(title.props.style)).toMatchObject({ fontSize: 15, ...font(300), color: colors.text });
    expect(title.props.accessibilityLabel).toBe(`${when}, Scheduled`);
    const rescheduled = inMeeting('F').getByText('Rescheduled');
    expect(flat(rescheduled.props.style).color).toBe(colors.muted);
    expect(inMeeting('F').queryByTestId('status-badge')).toBeNull();
    // Not rescheduled: no Rescheduled line.
    expect(inMeeting('P').queryByText('Rescheduled')).toBeNull();
  });

  it('a started meeting shows In progress; it is still Scheduled in the data', async () => {
    setStore(fakeStore('S1', { courseMembers: members, meetings: [P, F] }));
    await render(<CourseDetailScreen />);
    expect(inMeeting('P').getByLabelText(/, In progress$/)).toBeTruthy();
    expect(inMeeting('P').queryByText('Scheduled')).toBeNull();
    expect(inMeeting('F').getByLabelText(/, Scheduled$/)).toBeTruthy();
    expect(P.status).toBe('scheduled');
  });

  it('the badge switches live once the start passes', async () => {
    jest.useFakeTimers({ now: Date.now() });
    try {
      const soon = meeting({ id: 'SO', startsAt: new Date(Date.now() + 30 * 1000).toISOString() });
      setStore(fakeStore('S1', { courseMembers: members, meetings: [soon] }));
      await render(<CourseDetailScreen />);
      expect(inMeeting('SO').getByLabelText(/, Scheduled$/)).toBeTruthy();
      await act(async () => {
        jest.advanceTimersByTime(90 * 1000);
      });
      expect(inMeeting('SO').getByLabelText(/, In progress$/)).toBeTruthy();
      expect(tileStyle('SO').borderLeftColor).toBe(colors.success);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('group headings (AC 5)', () => {
  it('uppercase muted labels with counts, headers for screen readers, extra space above each group', async () => {
    setStore(fakeStore('S1', { courseMembers: members, meetings: [P, F, meeting({ id: 'F2', startsAt: at(8) }), C, X] }));
    await render(<CourseDetailScreen />);
    expect(headings()).toEqual(['IN PROGRESS (1)', 'UPCOMING (2)', 'HOMEWORK CHECK (1)', 'MEETING HISTORY (1)']);
    const h = screen.getByText('UPCOMING (2)');
    expect(flat(h.props.style)).toMatchObject({ fontSize: 13, color: colors.muted });
    const group = h.parent as unknown as { props: { style: unknown } };
    const gs = flat(group.props.style);
    expect(gs.marginTop).toBe(8);
    expect(gs.gap).toBe(10);
  });
});

describe('footer (AC 6, AC 7, AC 9)', () => {
  it('owner on a started meeting: pills under a divider, the ✕ last and red (ARU-126: icon pills)', async () => {
    setStore(fakeStore('M', { courseMembers: members, meetings: [P] }));
    await render(<CourseDetailScreen />);
    const footer = screen.getByTestId('actions-P');
    expect(flat(footer.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap', gap: 8, borderTopWidth: 1, borderTopColor: colors.border });
    expect(footerItems('P')).toEqual(['Edit meeting', 'Attended 0 of 1', 'Mark completed', 'Cancel meeting']);
    // ARU-234 AC 14: ✓ then ✕ together at the right end.
    expect(rightItems('P')).toEqual(['Mark completed', 'Cancel meeting']);
    expect(flat(screen.getByTestId('actions-right-P').props.style).marginLeft).toBe('auto');
    const pill = screen.getByRole('button', { name: 'Edit meeting' });
    expect(flat(pill.props.style)).toMatchObject({ backgroundColor: colors.primarySoft, borderRadius: 999, width: 30 });
    expect(within(pill).getByTestId('icon-create-outline').props.color).toBe(colors.primary);
    const cancel = screen.getByRole('button', { name: 'Cancel meeting' });
    expect(flat(cancel.props.style).backgroundColor).toBe(colors.dangerSoft);
    expect(within(cancel).getByTestId('icon-close').props.color).toBe(colors.danger);
    // Tap target: a 30 pt round pill + 7 pt slop on each side ≥ 44 pt both ways.
    expect(flat(pill.props.style).minHeight + pill.props.hitSlop.top + pill.props.hitSlop.bottom).toBeGreaterThanOrEqual(44);
    expect(flat(pill.props.style).width + pill.props.hitSlop.left + pill.props.hitSlop.right).toBeGreaterThanOrEqual(44);
  });

  it('owner on an upcoming meeting: Edit, then Cancel meeting in red', async () => {
    setStore(fakeStore('M', { courseMembers: members, meetings: [F] }));
    await render(<CourseDetailScreen />);
    expect(footerItems('F')).toEqual(['Edit meeting', 'Cancel meeting']);
    expect(rightItems('F')).toEqual(['Cancel meeting']);
    expect(flat(screen.getByRole('button', { name: 'Cancel meeting' }).props.style).backgroundColor).toBe(colors.dangerSoft);
  });

  // ARU-235 replaced the "You attended" chip and the red Undo: the question is plain text (not a button), then the
  // ✓ (chosen, filled green) and the ✕ (red tint, faded), last.
  it('listener who attended: a non-button question, then ✓ chosen in green and ✕ faded, last', async () => {
    setStore(fakeStore('S1', { courseMembers: members, meetings: [P], attendance: [{ meetingId: 'P', userId: 'S1', markedAt: at(0) }] as never }));
    await render(<CourseDetailScreen />);
    expect(footerItems('P')).toEqual(['Did you attend?', 'I attended', "I didn't attend"]);
    const question = inMeeting('P').getByText('Did you attend?');
    expect(question.props.accessibilityRole).toBeUndefined();
    expect(inMeeting('P').queryByText('✓ You attended')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Undo attendance' })).toBeNull();
    expect(flat(screen.getByRole('button', { name: 'I attended' }).props.style).backgroundColor).toBe(colors.success);
    const no = flat(screen.getByRole('button', { name: "I didn't attend" }).props.style);
    expect(no.backgroundColor).toBe(colors.dangerSoft);
    expect(no.opacity).toBe(0.4);
  });

  it('ARU-126: Mark homework checked is a green ✓ pill; a checked meeting has no Undo check', async () => {
    setStore(fakeStore('T', { courseMembers: members, meetings: [C, K] }));
    await render(<CourseDetailScreen />);
    const check = inMeeting('C').getByRole('button', { name: 'Mark homework checked' });
    expect(flat(check.props.style).backgroundColor).toBe(colors.successSoft);
    expect(within(check).getByTestId('icon-checkmark').props.color).toBe(colors.success);
    expect(screen.queryByRole('button', { name: 'Undo check' })).toBeNull();
  });

  it('Attended count is a link pill that opens the attendance screen', async () => {
    setStore(fakeStore('T', { courseMembers: members, meetings: [C] }));
    await render(<CourseDetailScreen />);
    const link = screen.getByRole('link', { name: 'Attended 0 of 1' });
    // ARU-126 AC 4: a people icon, then "0 of 1"; the screen reader label is unchanged.
    expect(within(link).getByTestId('icon-people-outline')).toBeTruthy();
    // ARU-122: the count's text is a pill text, upper case by style.
    expect(flat(within(link).getByText('0 of 1').props.style)).toMatchObject({ fontSize: 12, textTransform: 'uppercase' });
    await fireEvent.press(link);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/courses/[id]/meetings/[meetingId]/attendance',
      params: { id: 'A', meetingId: 'C' },
    });
  });

  it('a meeting with no actions has no footer and no divider', async () => {
    setStore(fakeStore('S1', { courseMembers: members, meetings: [F] }));
    await render(<CourseDetailScreen />);
    expect(screen.queryByTestId('actions-F')).toBeNull();
  });

  it('the tile is not one accessible element, so each action is reached on its own', async () => {
    setStore(fakeStore('M', { courseMembers: members, meetings: [P] }));
    await render(<CourseDetailScreen />);
    expect(screen.getByTestId('meeting-P').props.accessible).toBeUndefined();
    for (const name of ['Edit meeting', 'Mark completed', 'Cancel meeting']) expect(screen.getByRole('button', { name })).toBeTruthy();
  });
});
