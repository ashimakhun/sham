// ARU-234: lighter meeting tiles: white, no status badge (the status is read with the date), the link as a site-name
// pill, the homework in one grey inset block, ✓ / ✕ at the right end of the footer, green / grey history bars.
// Course A owned by mentor M; S1 a student listener; N a mentor listener; teacher T.
import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Linking, StyleSheet } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import { HISTORY_CANCELED_ACCENT, historyAccent, linkSite } from '@/lib/meetings';
import { colors, formatDateTime } from '@/lib/theme';
import type { HomeworkAssignment, Meeting } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const HOUR = 60 * 60 * 1000;
const at = (h: number) => new Date(Date.now() + h * HOUR).toISOString();
const meeting = (over: Partial<Meeting> & { id: string }): Meeting => ({
  courseId: 'A',
  startsAt: at(24),
  topic: '',
  status: 'scheduled',
  createdById: 'M',
  createdAt: at(-100),
  ...over,
});
const P = meeting({ id: 'P', startsAt: at(-1), location: 'https://us02web.zoom.us/j/123?pwd=x' });
const F = meeting({ id: 'F', startsAt: at(5), location: 'https://www.example.org/room' });
const R = meeting({ id: 'R', startsAt: at(8), location: 'Room 204' });
const C = meeting({ id: 'C', startsAt: at(-20), status: 'completed', location: 'https://zoom.us/j/9' });
const D = meeting({ id: 'D', startsAt: at(-30), status: 'completed' });
const K = meeting({ id: 'K', startsAt: at(-40), status: 'completed', homeworkCheckedAt: at(-30), homeworkCheckedById: 'T', location: 'https://zoom.us/j/9' });
const X = meeting({ id: 'X', startsAt: at(-10), status: 'canceled' });
const asg = (id: string, meetingId: string, dueAt?: string): HomeworkAssignment => ({
  id,
  courseId: 'A',
  meetingId,
  title: `Task ${id}`,
  description: '',
  createdById: 'M',
  createdAt: at(-15),
  ...(dueAt ? { dueAt } : {}),
});
const DUE = at(48);
const assignments = [asg('a1', 'C', DUE), asg('a2', 'D'), asg('a3', 'K')];
const counts = { a1: { sent: 5, listeners: 8 }, a3: { sent: 6, listeners: 8 } };
const members = [member('A', 'S1'), member('A', 'N')];

const flat = (s: unknown) => StyleSheet.flatten((typeof s === 'function' ? s({ pressed: false }) : s) as never);
const tileStyle = (id: string) => flat(screen.getByTestId(`meeting-${id}`).props.style);
const inMeeting = (id: string) => within(screen.getByTestId(`meeting-${id}`));

function open(who: 'T' | 'M' | 'N' | 'S1', over: Record<string, unknown> = {}) {
  setStore(
    fakeStore(who, {
      courseMembers: members,
      meetings: [P, F, R, C, D, K, X],
      assignments,
      assignmentSentCounts: counts,
      ...over,
    } as never),
  );
  return render(<CourseDetailScreen />);
}

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('linkSite (AC 5, AC 7)', () => {
  it.each([
    ['https://zoom.us/j/1', 'zoom.us'],
    ['https://us02web.zoom.us/j/1', 'zoom.us'],
    ['https://www.zoom.us/j/1', 'zoom.us'],
    ['https://www.example.org/x', 'example.org'],
    ['http://meet.google.com/abc-defg', 'meet.google.com'],
    ['https://user:pw@Teams.Microsoft.com/l/1', 'teams.microsoft.com'],
  ])('%s → %s', (url, site) => expect(linkSite(url)).toBe(site));
  it('no readable host → null (the pill says "Meeting link")', () => {
    expect(linkSite('https://')).toBeNull();
    expect(linkSite('https://...')).toBeNull();
  });
});

describe('tiles (AC 1–3, AC 15)', () => {
  it('white, outlined, no status badge; the date is 15 pt regular, read with its status', async () => {
    await open('T');
    expect(screen.queryByTestId('status-badge')).toBeNull();
    for (const id of ['P', 'F', 'C', 'K', 'X']) expect(tileStyle(id)).toMatchObject({ backgroundColor: colors.card, borderWidth: 1 });
    const date = screen.getByTestId('meeting-date-P');
    expect(flat(date.props.style)).toMatchObject({ fontSize: 15 });
    expect(date.props.accessibilityLabel).toBe(`${formatDateTime(P.startsAt)}, In progress`);
    expect(screen.getByTestId('meeting-date-F').props.accessibilityLabel).toMatch(/, Scheduled$/);
    expect(screen.getByTestId('meeting-date-C').props.accessibilityLabel).toMatch(/, Completed$/);
    expect(screen.getByTestId('meeting-date-X').props.accessibilityLabel).toMatch(/, Canceled$/);
    expect(flat(screen.getByTestId('meeting-date-X').props.style).color).toBe(colors.muted);
    expect(flat(screen.getByTestId('meeting-date-F').props.style).color).toBe(colors.text);
  });

  it('history bars: green for completed, grey #9CA3AF for canceled', async () => {
    expect(historyAccent('completed')).toBe(colors.success);
    expect(historyAccent('canceled')).toBe('#9CA3AF');
    await open('T');
    expect(tileStyle('K').borderLeftColor).toBe(colors.success);
    expect(tileStyle('X').borderLeftColor).toBe(HISTORY_CANCELED_ACCENT);
  });

  it('AC 4: the awaiting group reads "HOMEWORK CHECK (n)"', async () => {
    await open('T');
    expect(screen.getByText('HOMEWORK CHECK (2)')).toBeTruthy();
    expect(screen.queryByText(/AWAITING HOMEWORK CHECK/)).toBeNull();
  });
});

describe('the meeting link (AC 5–9)', () => {
  it('in progress and upcoming: a site pill that opens the full link; the address itself is not shown', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await open('S1');
    const pill = screen.getByTestId('meeting-link-P');
    expect(within(pill).getByText('zoom.us')).toBeTruthy();
    expect(pill.props.accessibilityRole).toBe('link');
    expect(pill.props.accessibilityLabel).toBe('Open meeting link: zoom.us');
    expect(within(screen.getByTestId('meeting-link-F')).getByText('example.org')).toBeTruthy();
    expect(screen.queryByText(/https:\/\//)).toBeNull();
    await fireEvent.press(pill);
    expect(openURL).toHaveBeenCalledWith('https://us02web.zoom.us/j/123?pwd=x');
  });

  it('the pill sits in the date row, which wraps', async () => {
    await open('S1');
    const row = screen.getByTestId('meeting-link-P').parent!;
    expect(flat(row.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  });

  it('AC 7: an unreadable host says "Meeting link"', async () => {
    await open('S1', { meetings: [meeting({ id: 'U', location: 'https://...' })] });
    expect(within(screen.getByTestId('meeting-link-U')).getByText('Meeting link')).toBeTruthy();
  });

  it('AC 8: a room is plain muted text, no pill', async () => {
    await open('S1');
    expect(inMeeting('R').getByText('Room 204')).toBeTruthy();
    expect(screen.queryByTestId('meeting-link-R')).toBeNull();
  });

  it('AC 9: completed meetings (Homework check and history) show no link', async () => {
    await open('T');
    expect(screen.queryByTestId('meeting-link-C')).toBeNull();
    expect(screen.queryByTestId('meeting-link-K')).toBeNull();
    expect(inMeeting('C').queryByText(/zoom/)).toBeNull();
  });
});

describe('the homework block (AC 10–13)', () => {
  it('deadline and "sent 5 of 8"; no title, prefix or paper icon', async () => {
    await open('S1');
    const block = inMeeting('C');
    expect(block.getByText(formatDateTime(DUE))).toBeTruthy();
    expect(block.getByText('sent 5 of 8')).toBeTruthy();
    expect(block.queryByText(/Task a1/)).toBeNull();
    expect(block.queryByText(/Homework:/)).toBeNull();
    expect(block.queryByTestId('icon-document-text-outline')).toBeNull();
    expect(inMeeting('D').getByText('No deadline')).toBeTruthy();
  });

  it.each(['T', 'M'] as const)('%s: the whole block opens Homework sent, with a 20 pt ›', async (who) => {
    await open(who);
    const block = screen.getByTestId('homework-sent-C');
    expect(block.props.accessibilityRole).toBe('link');
    expect(block.props.accessibilityLabel).toBe(`Homework «Task a1», due ${formatDateTime(DUE)}, sent 5 of 8`);
    expect(within(block).getByTestId('icon-chevron-forward').props.size).toBe(20);
    await fireEvent.press(block);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/courses/[id]/meetings/[meetingId]/homework-sent',
      params: { id: 'A', meetingId: 'C' },
    });
  });

  it.each(['S1', 'N'] as const)('%s: plain block, no ›, no link role', async (who) => {
    await open(who);
    const block = screen.getByTestId('homework-sent-C');
    expect(block.props.accessibilityRole).toBeUndefined();
    expect(within(block).queryByTestId('icon-chevron-forward')).toBeNull();
    expect(block.props.accessibilityLabel).toMatch(/^Homework «Task a1»/);
  });

  it('AC 12: no count loaded → only the deadline; the label leaves the count out; still a link for the owner', async () => {
    await open('M', { assignmentSentCounts: {} });
    expect(screen.queryByTestId('homework-sent-C')).toBeNull();
    const block = within(screen.getByTestId('assignment-C')).getByRole('link');
    expect(block.props.accessibilityLabel).toBe(`Homework «Task a1», due ${formatDateTime(DUE)}`);
    expect(screen.queryByText(/sent \d of/)).toBeNull();
  });

  it('AC 13: no deadline is read as "no deadline"', async () => {
    await open('S1');
    expect(within(screen.getByTestId('assignment-D')).getByLabelText('Homework «Task a2», due no deadline')).toBeTruthy();
  });

  it('AC 15: history shows "sent 6 of 8" (a link with › for the owner)', async () => {
    await open('M');
    const line = screen.getByTestId('homework-sent-K');
    expect(within(line).getByText('sent 6 of 8')).toBeTruthy();
    expect(line.props.accessibilityRole).toBe('link');
    expect(within(line).getByTestId('icon-chevron-forward')).toBeTruthy();
  });
});

describe('footer (AC 14)', () => {
  it('owner, in progress: pencil and people on the left; ✓ then ✕ together on the right', async () => {
    await open('M');
    const right = screen.getByTestId('actions-right-P');
    expect(flat(right.props.style)).toMatchObject({ marginLeft: 'auto', flexDirection: 'row' });
    expect(within(right).getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['Mark completed', 'Cancel meeting']);
    const left = within(screen.getByTestId('actions-P'));
    expect(left.getByRole('button', { name: 'Edit meeting' })).toBeTruthy();
  });

  it('Homework check: ✓ Mark homework checked on the right', async () => {
    await open('M');
    expect(within(screen.getByTestId('actions-right-C')).getByRole('button', { name: 'Mark homework checked' })).toBeTruthy();
  });

  // ARU-235 AC 1: a listening student's right group holds only the attendance ✓ / ✕ (no status actions).
  it('a student has no status actions on the right, only the attendance ✓ / ✕', async () => {
    await open('S1');
    const right = within(screen.getByTestId('actions-right-P'));
    expect(right.getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['I attended', "I didn't attend"]);
  });
});
