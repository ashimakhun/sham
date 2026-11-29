// QA ARU-205: the roles the developer's tests leave out. AC A for the discipline and Knowledge base PDF cards as
// teacher, mentor and student; AC B for the course cards that hold their own buttons (chat icon, Show description):
// the card that opts out of grouping gets no button role, so a button never wraps a button, and the inner buttons keep
// their names (ARU-27 / ARU-34 / ARU-194).
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';

import MaterialsScreen from '@/app/(tabs)/materials';
import { CourseCard } from '@/components/CourseCard';
import { DisciplineCard } from '@/components/Disciplines';
import type { Course } from '@/lib/types';

import { courseA, fakeStore, member } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

type Node = { type: unknown; props: Record<string, unknown>; children: unknown[] };
type TextNode = string | { children?: TextNode[] | null };
const textOf = (n: TextNode): string => (typeof n === 'string' ? n : (n.children ?? []).map(textOf).join(''));
const isButton = (n: Node) => n.props?.role === 'button' || n.props?.accessibilityRole === 'button';

/** Host elements that take a press. */
function pressables(root: Node) {
  const out: Node[] = [];
  const walk = (n: unknown) => {
    if (!n || typeof n !== 'object') return;
    const node = n as Node;
    if (typeof node.type === 'string' && typeof node.props?.onClick === 'function') out.push(node);
    node.children?.forEach(walk);
  };
  walk(root);
  return out;
}
/** How many buttons sit inside another button (a screen reader cannot reach the inner one). */
function nestedButtons(root: Node) {
  let count = 0;
  const walk = (n: unknown, inside: boolean) => {
    if (!n || typeof n !== 'object') return;
    const node = n as Node;
    const button = typeof node.type === 'string' && isButton(node);
    if (button && inside) count += 1;
    node.children?.forEach((c) => walk(c, inside || button));
  };
  walk(root, false);
  return count;
}

const LONG = 'Line one of the course.\n\nSecond paragraph that goes on and on, well past two lines on any phone.';
const longCourse: Course = { ...courseA, description: LONG };
const hidden = { includeHiddenElements: true };
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
type LayoutProps = { onLayout: (e: ReturnType<typeof layout>) => void };
async function cutShort() {
  await act(async () => {
    (screen.getByTestId('course-description-preview', hidden).props as LayoutProps).onLayout(layout(44));
  });
  await act(async () => {
    (screen.getByTestId('course-description-measure', hidden).props as LayoutProps).onLayout(layout(110));
  });
}

const discipline = { id: 'D1', name: 'Maths', hidden: false, createdById: 'T', createdAt: '2026-10-01T10:00:00.000Z' };
const file = {
  id: 'F1',
  authorId: 'T',
  name: 'Book one',
  description: 'First chapter',
  storagePath: 'F1.pdf',
  sizeBytes: 2048,
  createdAt: '2026-10-20T10:00:00.000Z',
  updatedAt: '2026-10-20T10:00:00.000Z',
};

beforeEach(() => jest.clearAllMocks());

describe('ARU-205 QA · AC A: discipline and PDF cards for every role', () => {
  it.each(['T', 'M', 'S1'] as const)('%s: a discipline card is one grouped button that opens the discipline', async (who) => {
    setStore(fakeStore(who));
    const { container } = await render(<DisciplineCard discipline={discipline} />);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props.accessible).not.toBe(false);
    expect(buttons[0].props.tabIndex).not.toBe(-1);
    expect(buttons[0].props.accessibilityLabel).toBeUndefined();
    expect(buttons[0]).toHaveTextContent(/Maths/);
    expect(nestedButtons(container as unknown as Node)).toBe(0);
    await fireEvent.press(buttons[0]);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/disciplines/[id]', params: { id: 'D1' } });
  });

  it.each(['T', 'M', 'S1'] as const)('%s: a Knowledge base PDF card is one grouped button that opens the file', async (who) => {
    setStore(fakeStore(who, { materialFiles: [file] }));
    const { container } = await render(<MaterialsScreen />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Knowledge base' }));
    const cards = screen.getAllByRole('button').filter((b) => /Book one/.test(textOf(b)));
    expect(cards).toHaveLength(1);
    expect(cards[0].props.accessible).not.toBe(false);
    expect(cards[0].props.tabIndex).not.toBe(-1);
    expect(cards[0].props.accessibilityLabel).toBeUndefined();
    expect(textOf(cards[0])).toMatch(/Book one.*First chapter.*Teacher Tess/);
    expect(nestedButtons(container as unknown as Node)).toBe(0);
    await fireEvent.press(cards[0]);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/materials/files/[id]', params: { id: 'F1' } });
  });
});

describe('ARU-205 QA · AC B: course cards with their own buttons keep no role on the card', () => {
  it.each([
    ['short card with the chat icon (teacher)', 'T', false, ['Open chat for Algebra']],
    ['short card with the chat icon (student in the course)', 'S1', false, ['Open chat for Algebra']],
    ['cut-short plain card (mentor not in the chat)', 'N', true, ['Show description']],
    ['cut-short card with the chat icon (teacher)', 'T', true, ['Show description', 'Open chat for Algebra']],
  ] as const)('%s', async (_, who, long, names) => {
    setStore(fakeStore(who, { courseMembers: [member('A', 'S1')] }));
    const { container } = await render(<CourseCard course={long ? longCourse : courseA} />);
    if (long) await cutShort();
    const root = container as unknown as Node;
    // The card itself: opted out of grouping, no role, no keyboard stop.
    const cards = pressables(root).filter((p) => p.props.accessible === false && p.props['aria-hidden'] !== true);
    expect(cards.length).toBeGreaterThanOrEqual(1);
    for (const card of cards) {
      expect(isButton(card)).toBe(false);
      expect(card.props.tabIndex).toBe(-1);
    }
    expect(nestedButtons(root)).toBe(0);
    // Inner buttons keep their names.
    for (const name of names) expect(screen.getByRole('button', { name })).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(names.length + 1);
  });
});
