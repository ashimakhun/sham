// ARU-248: on a listener's tile with the attendance question, the question and its ✓ / ✕ get their own row below the
// notes row (one divider); without other actions the footer is the attendance row alone; other roles unchanged.
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import type { Meeting, MeetingListenerNote } from '@/lib/types';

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
const P = meeting({ id: 'P', startsAt: at(-1) }); // in progress
const C = meeting({ id: 'C', startsAt: at(-20), status: 'completed' }); // awaiting check, no notes
const CN = meeting({ id: 'CN', startsAt: at(-30), status: 'completed' }); // awaiting check, someone's notes
const note: MeetingListenerNote = {
  id: 'n2',
  meetingId: 'CN',
  courseId: 'A',
  authorId: 'S2',
  body: 'hi',
  createdAt: at(-10),
  updatedAt: at(-10),
  isPublic: true,
};
const members = [member('A', 'S1'), member('A', 'S2')];
const flat = (s: unknown) => StyleSheet.flatten(s as never) ?? {};
type Node = { props: Record<string, unknown>; children?: (Node | string)[] };
// Screen-reader order: each control (a role or the question) in view order.
const labels = (testID: string): string[] => {
  const out: string[] = [];
  const walk = (n: Node | string) => {
    if (typeof n === 'string') return;
    const id = n.props.testID as string | undefined;
    if (id?.startsWith('attend-question')) return void out.push('Did you attend?');
    if (n.props.accessibilityRole && n.props.accessibilityLabel) return void out.push(n.props.accessibilityLabel as string);
    (n.children ?? []).forEach(walk);
  };
  walk(screen.getByTestId(testID) as unknown as Node);
  return out;
};

function open(who: string) {
  setStore(fakeStore(who, { courseMembers: members, meetings: [P, C, CN], attendance: [], meetingListenerNotes: [note] } as never));
}

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('listener (AC 1–4, AC 11)', () => {
  it('AC 1 / AC 2 / AC 11: the notes row on top («Notes», then the pencil), the attendance row below with nothing in between', async () => {
    open('S1');
    await render(<CourseDetailScreen />);
    const row = screen.getByTestId('attend-row-CN');
    expect(within(row).getByText('Did you attend?')).toBeTruthy();
    expect(within(row).getAllByRole('button').map((b) => b.props.accessibilityLabel)).toEqual(['I attended', "I didn't attend"]);
    expect(within(row).queryByRole('button', { name: 'Add notes' })).toBeNull();
    expect(within(row).queryByRole('link', { name: 'Notes' })).toBeNull();
    // ✓ / ✕ sit at the right end of the attendance row.
    expect(within(row).getByTestId('actions-right-CN')).toBeTruthy();
    expect(flat(screen.getByTestId('actions-right-CN').props.style).marginLeft).toBe('auto');
    // Footer order: Notes, Add notes, then the question and its answers.
    expect(labels('actions-CN')).toEqual(['Notes', 'Add notes', 'Did you attend?', 'I attended', "I didn't attend"]);
  });

  it('AC 3: one divider on the footer column, rows 8 pt apart, none on the rows', async () => {
    open('S1');
    await render(<CourseDetailScreen />);
    const footer = screen.getByTestId('actions-C');
    expect(flat(footer.props.style)).toMatchObject({ flexDirection: 'column', gap: 8, borderTopWidth: 1 });
    const rows = (footer as unknown as Node).children!;
    expect(rows).toHaveLength(2);
    expect(flat(screen.getByTestId('attend-row-C').props.style).borderTopWidth).toBeUndefined();
  });

  it('AC 10: the attendance row never wraps; the question can shrink and wrap', async () => {
    open('S1');
    await render(<CourseDetailScreen />);
    expect(flat(screen.getByTestId('attend-row-C').props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'nowrap' });
    const q = screen.getByTestId('attend-question-C');
    expect(flat(q.props.style).flexShrink).toBe(1);
    expect(q.props.numberOfLines).toBeUndefined();
  });

  it('AC 4: an In progress meeting has the attendance row alone (no notes row)', async () => {
    open('S1');
    await render(<CourseDetailScreen />);
    const footer = screen.getByTestId('actions-P');
    expect(flat(footer.props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'nowrap', borderTopWidth: 1 });
    expect(labels('actions-P')).toEqual(['Did you attend?', 'I attended', "I didn't attend"]);
  });
});

describe('other roles (AC 7)', () => {
  it('the owner keeps one wrapping footer row, no attendance row', async () => {
    open('M');
    await render(<CourseDetailScreen />);
    expect(screen.queryByTestId('attend-row-C')).toBeNull();
    expect(flat(screen.getByTestId('actions-C').props.style)).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  });
});
