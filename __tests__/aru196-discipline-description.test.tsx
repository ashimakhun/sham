// ARU-196: a discipline's description. The teacher writes it on New discipline and changes it on the discipline page
// (the course DescriptionEditor); everyone who sees the discipline reads it formatted on the page and as a 2-line
// plain preview on the card, with the course card's "Show description" pop-up when it is cut short (AC 4a).
// Store: aru196-store-discipline-description; database: supabase/tests/aru196_discipline_description.test.sql.
// Layout events don't fire in Jest, so the card tests fire them by hand (as aru194-show-description).
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Linking } from 'react-native';

import DisciplineScreen from '@/app/disciplines/[id]';
import NewDisciplineScreen from '@/app/disciplines/new';
import { DisciplineCard } from '@/components/Disciplines';
import { LanguageProvider } from '@/i18n/LanguageProvider';
import { DISCIPLINE_DESCRIPTION_MAX } from '@/lib/disciplines';
import { font } from '@/lib/fonts';
import { COURSE_DESCRIPTION_MAX } from '@/lib/markdown';
import type { CourseFeedback, Discipline } from '@/lib/types';

import { courseA, fakeStore, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';
import { fieldText, GAP, pieceFont } from './helpers/richField';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const RICH = '**Bold** and _it_\n- item one\n- item two\n[Docs](https://example.com) [bad](javascript:alert(1))';
const RICH_PLAIN = 'Bold and it item one item two Docs [bad](javascript:alert(1))';
const D = (over: Partial<Discipline> = {}): Discipline => ({
  id: 'D1',
  name: 'Math',
  hidden: false,
  description: RICH,
  createdById: 'T',
  createdAt: '2026-11-01T10:00:00.000Z',
  ...over,
});
const review: CourseFeedback = {
  id: 'F1',
  courseId: 'A',
  userId: 'S1',
  rating: 4,
  body: 'Good',
  createdAt: '2026-11-02T10:00:00.000Z',
  updatedAt: '2026-11-02T10:00:00.000Z',
};
const withReview = { courses: [{ ...courseA, disciplineId: 'D1' }], courseFeedback: [review] };

const hidden = { includeHiddenElements: true };
const showLabel = { name: 'Show description' };
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
async function measure(clamped: number, full: number) {
  await fireEvent(screen.getByTestId('course-description-preview', hidden), 'layout', layout(clamped));
  await fireEvent(screen.getByTestId('course-description-measure', hidden), 'layout', layout(full));
}
const isDisabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) => !!el.props.accessibilityState?.disabled;
const tool = (name: string) => screen.getByRole('button', { name });
const TOOLS = ['Bold', 'Italic', 'Bulleted list', 'Numbered list'];
const isOpen = () => screen.queryByTestId('course-description-dialog') !== null;
function modalHandlers() {
  type El = { props: Record<string, unknown>; parent: El | null };
  let node = screen.getByTestId('course-description-dialog') as unknown as El | null;
  while (node && typeof node.props.onRequestClose !== 'function') node = node.parent;
  if (!node) throw new Error('no Modal');
  return node.props as { onRequestClose: () => void };
}

type Node = { type: unknown; props: Record<string, unknown>; children: unknown[] };
/** Host elements that take a click (react-native-web Pressables). */
function clickables(root: Node) {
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
const isStop = (n: Node) => n.props.tabIndex !== -1 && n.props.focusable !== false;

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  jest.useRealTimers();
  params.id = 'D1';
});

it('the limit is the course description limit', () => {
  expect(DISCIPLINE_DESCRIPTION_MAX).toBe(10_000);
  expect(DISCIPLINE_DESCRIPTION_MAX).toBe(COURSE_DESCRIPTION_MAX);
});

describe('AC 1: New discipline', () => {
  const name = () => screen.getByPlaceholderText('e.g. Mathematics');
  const field = () => screen.getByTestId('new-discipline-description');
  const create = () => screen.getByRole('button', { name: 'Create discipline' });

  it('has the label, the four toolbar buttons and the discipline placeholder; the field is named by the label', async () => {
    setStore(fakeStore('T'));
    await render(<NewDisciplineScreen />);
    for (const t of TOOLS) expect(tool(t)).toBeTruthy();
    expect(screen.getByText('Description (optional)')).toBeTruthy();
    expect(screen.getByLabelText('Description (optional)').props.testID).toBe('new-discipline-description');
    expect(screen.queryByLabelText('Notes')).toBeNull();
    expect(screen.getByPlaceholderText('What is this discipline about?')).toBeTruthy();
    expect(screen.queryByPlaceholderText('What is this course about?')).toBeNull();
    expect(screen.queryByRole('button', { name: /link/i })).toBeNull();
  });

  it('Russian: label and placeholder', async () => {
    setStore(fakeStore('T', { currentUser: { ...users.T, language: 'ru' } }));
    await render(
      <LanguageProvider>
        <NewDisciplineScreen />
      </LanguageProvider>,
    );
    await act(async () => {});
    expect(screen.getByText('Описание (необязательно)')).toBeTruthy();
    expect(screen.getByPlaceholderText('О чём эта дисциплина?')).toBeTruthy();
  });

  it('creates with a description, marks kept; a toolbar button works at the cursor', async () => {
    const s = fakeStore('T');
    setStore(s);
    await render(<NewDisciplineScreen />);
    await fireEvent.changeText(name(), 'Music');
    await fireEvent.changeText(field(), 'Scales');
    await fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start: 0, end: 0 } } });
    await fireEvent.press(tool('Bulleted list'));
    // ARU-250 AC 2: the field shows a bullet, with no `- ` typed into the text; the created description has it.
    expect(fieldText(field())).toBe(`•${GAP}Scales`);
    await fireEvent.press(create());
    await waitFor(() =>
      expect(s.addDiscipline).toHaveBeenCalledWith({ id: expect.any(String), name: 'Music', hidden: false, description: '- Scales' }),
    );
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it('creates without a description (also for only spaces): no description is sent', async () => {
    const s = fakeStore('T');
    setStore(s);
    await render(<NewDisciplineScreen />);
    await fireEvent.changeText(name(), 'Music');
    await fireEvent.changeText(field(), '  \n ');
    await fireEvent.press(create());
    await waitFor(() => expect(s.addDiscipline).toHaveBeenCalledWith({ id: expect.any(String), name: 'Music', hidden: false }));
  });

  it('AC 6: the counter shows from 9,000, typing past 10,000 keeps what fits and shows the message', async () => {
    setStore(fakeStore('T'));
    await render(<NewDisciplineScreen />);
    await fireEvent.changeText(field(), 'a'.repeat(9_000));
    expect(screen.getByText('9,000 / 10,000')).toBeTruthy();
    await fireEvent.changeText(field(), 'a'.repeat(10_005));
    expect(field().props.value).toHaveLength(10_000);
    expect(screen.getByText('Description can be at most 10,000 characters.')).toBeTruthy();
  });

  it('AC 6: an emoji counts as 1 and is never cut in half', async () => {
    setStore(fakeStore('T'));
    await render(<NewDisciplineScreen />);
    await fireEvent.changeText(field(), 'a'.repeat(9_999) + '😀');
    expect(field().props.value).toBe('a'.repeat(9_999) + '😀');
    await fireEvent.changeText(field(), 'a'.repeat(9_999) + '😀😀');
    expect(field().props.value).toBe('a'.repeat(9_999) + '😀');
  });

  it('AC 9: a failed create shows the error in red and keeps the name, the text and its marks; while creating the field is disabled', async () => {
    let fail: (e: Error) => void = () => {};
    const s = fakeStore('T', {
      addDiscipline: jest.fn(() => new Promise<void>((_r, reject) => (fail = reject))),
    });
    setStore(s);
    await render(<NewDisciplineScreen />);
    await fireEvent.changeText(name(), 'Music');
    await fireEvent.changeText(field(), '**Scales**');
    await fireEvent.press(create());
    await waitFor(() => expect(field().props.editable).toBe(false));
    for (const t of TOOLS) expect(isDisabled(tool(t))).toBe(true);
    await act(async () => fail(new Error('Could not reach the server. Check your connection and try again.')));
    expect(await screen.findByText('Could not reach the server. Check your connection and try again.')).toBeTruthy();
    expect(field().props.value).toBe('**Scales**');
    expect(name().props.value).toBe('Music');
    expect(field().props.editable).not.toBe(false);
    expect(router.back).not.toHaveBeenCalled();
  });

  it.each(['M', 'S1'] as const)('%s gets "Not allowed" and no field', async (who) => {
    setStore(fakeStore(who));
    await render(<NewDisciplineScreen />);
    expect(screen.getByText('Not allowed')).toBeTruthy();
    expect(screen.queryByTestId('new-discipline-description')).toBeNull();
  });
});

describe('AC 2 / AC 5: the teacher changes it on the discipline page', () => {
  const store = (over = {}, d: Partial<Discipline> = { description: 'Numbers' }) => fakeStore('T', { disciplines: [D(d)], ...over });
  const field = () => screen.getByTestId('edit-discipline-description');
  const save = () => screen.getByRole('button', { name: 'Save' });

  it('shows the saved text in the editor with the toolbar and the discipline placeholder', async () => {
    setStore(store());
    await render(<DisciplineScreen />);
    expect(field().props.value).toBe('Numbers');
    expect(screen.getByLabelText('Description (optional)').props.testID).toBe('edit-discipline-description');
    expect(field().props.placeholder).toBe('What is this discipline about?');
    for (const t of TOOLS) expect(tool(t)).toBeTruthy();
  });

  it('Save is enabled only when the trimmed text differs; it saves the trimmed text with its marks', async () => {
    const s = store();
    setStore(s);
    await render(<DisciplineScreen />);
    expect(isDisabled(save())).toBe(true);
    await fireEvent.changeText(field(), '  Numbers \n');
    expect(isDisabled(save())).toBe(true);
    await fireEvent.changeText(field(), 'Numbers');
    await fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start: 0, end: 7 } } });
    await fireEvent.press(tool('Bold'));
    // ARU-250 AC 1: the field shows the word bold with no asterisks; Save stores the marks.
    expect(fieldText(field())).toBe('Numbers');
    expect(pieceFont(field(), 'Numbers')).toBe(font(600).fontFamily);
    expect(isDisabled(save())).toBe(false);
    await fireEvent.press(save());
    await waitFor(() => expect(s.setDisciplineDescription).toHaveBeenCalledWith('D1', '**Numbers**'));
  });

  it('clearing and saving sends an empty description', async () => {
    const s = store();
    setStore(s);
    await render(<DisciplineScreen />);
    await fireEvent.changeText(field(), '   ');
    await fireEvent.press(save());
    await waitFor(() => expect(s.setDisciplineDescription).toHaveBeenCalledWith('D1', ''));
  });

  it('a double tap saves once', async () => {
    const s = store();
    setStore(s);
    await render(<DisciplineScreen />);
    await fireEvent.changeText(field(), 'Once');
    const button = save();
    await act(async () => {
      fireEvent.press(button);
      fireEvent.press(button);
    });
    await waitFor(() => expect(s.setDisciplineDescription).toHaveBeenCalledTimes(1));
  });

  it('while saving the field and toolbar are disabled, the Hidden switch is not', async () => {
    let finish: () => void = () => {};
    const s = store({ setDisciplineDescription: jest.fn(() => new Promise<void>((r) => (finish = r))) });
    setStore(s);
    await render(<DisciplineScreen />);
    await fireEvent.changeText(field(), 'New text');
    await fireEvent.press(save());
    await waitFor(() => expect(field().props.editable).toBe(false));
    for (const t of TOOLS) expect(isDisabled(tool(t))).toBe(true);
    expect(screen.getByLabelText('Hidden discipline').props.disabled).not.toBe(true);
    await act(async () => finish());
  });

  it('after a save the field follows the saved text again', async () => {
    const s = store();
    setStore(s);
    const view = await render(<DisciplineScreen />);
    await fireEvent.changeText(field(), ' New text ');
    await fireEvent.press(save());
    await waitFor(() => expect(s.setDisciplineDescription).toHaveBeenCalled());
    setStore(store({}, { description: 'New text' }));
    await view.rerender(<DisciplineScreen />);
    expect(field().props.value).toBe('New text');
    expect(isDisabled(save())).toBe(true);
  });

  it('a change from another device replaces the text only while I have not typed', async () => {
    setStore(store());
    const view = await render(<DisciplineScreen />);
    setStore(store({}, { description: 'From elsewhere' }));
    await view.rerender(<DisciplineScreen />);
    expect(field().props.value).toBe('From elsewhere');
    await fireEvent.changeText(field(), 'Mine');
    setStore(store({}, { description: 'Again elsewhere' }));
    await view.rerender(<DisciplineScreen />);
    expect(field().props.value).toBe('Mine');
    expect(isDisabled(save())).toBe(false);
  });

  it('AC 9: a failed save shows the error in red and keeps the text; the Hidden switch error is separate', async () => {
    const s = store({
      setDisciplineDescription: jest.fn(async () => {
        throw new Error('Could not reach the server. Check your connection and try again.');
      }),
    });
    setStore(s);
    await render(<DisciplineScreen />);
    await fireEvent.changeText(field(), '**Kept** text');
    await fireEvent.press(save());
    expect(await screen.findAllByText('Could not reach the server. Check your connection and try again.')).toHaveLength(1);
    expect(field().props.value).toBe('**Kept** text');
    expect(isDisabled(save())).toBe(false);
  });

  it('the discipline was deleted meanwhile: "Discipline not found." shows', async () => {
    setStore(
      store({
        setDisciplineDescription: jest.fn(async () => {
          throw new Error('Discipline not found.');
        }),
      }),
    );
    await render(<DisciplineScreen />);
    await fireEvent.changeText(field(), 'x');
    await fireEvent.press(save());
    expect(await screen.findByText('Discipline not found.')).toBeTruthy();
  });

  it('AC 6: a description over the limit opens whole, can only shrink, and Save waits until it fits', async () => {
    setStore(store({}, { description: 'a'.repeat(10_500) }));
    await render(<DisciplineScreen />);
    expect(field().props.value).toHaveLength(10_500);
    await fireEvent.changeText(field(), 'a'.repeat(10_501));
    expect(field().props.value).toHaveLength(10_500);
    await fireEvent.changeText(field(), 'a'.repeat(10_200));
    expect(isDisabled(save())).toBe(true);
    await fireEvent.changeText(field(), 'a'.repeat(10_000));
    expect(isDisabled(save())).toBe(false);
  });

  it('AC 6: at 9,999 with a selection, Bold changes nothing and shows the message', async () => {
    setStore(store({}, { description: 'a'.repeat(9_999) }));
    await render(<DisciplineScreen />);
    await fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start: 0, end: 3 } } });
    await fireEvent.press(tool('Bold'));
    expect(field().props.value).toHaveLength(9_999);
    expect(screen.getByText('Description can be at most 10,000 characters.')).toBeTruthy();
  });

  it.each(['M', 'N', 'S1'] as const)('%s: no editor and no Save', async (who) => {
    setStore(fakeStore(who, { disciplines: [D()] }));
    await render(<DisciplineScreen />);
    expect(screen.queryByTestId('edit-discipline-description')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.queryByText('Description (optional)')).toBeNull();
  });
});

describe('AC 3: shown formatted on the discipline page', () => {
  it.each(['T', 'M', 'S1'] as const)('%s reads it formatted; only the web link can be tapped', async (who) => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    setStore(fakeStore(who, { disciplines: [D()] }));
    await render(<DisciplineScreen />);
    const full = screen.getByTestId('course-description-full');
    expect(within(full).getByText('Bold')).toBeTruthy();
    expect(within(full).queryByText(/\*\*/)).toBeNull();
    expect(within(full).getByText('item one')).toBeTruthy();
    await fireEvent.press(within(full).getByRole('link', { name: 'Docs' }));
    expect(open).toHaveBeenCalledWith('https://example.com');
    expect(within(full).queryAllByRole('link')).toHaveLength(1);
    expect(within(full).getByText(/\[bad\]\(javascript:alert\(1\)\)/)).toBeTruthy();
  });

  it.each([[''], [undefined]])('no description (%p): nothing extra', async (description) => {
    setStore(fakeStore('S1', { disciplines: [D({ description })] }));
    await render(<DisciplineScreen />);
    expect(screen.queryByTestId('course-description-full')).toBeNull();
    expect(screen.getByText('Math')).toBeTruthy();
  });

  it('a hidden discipline is "Discipline not found" for a student, so no description', async () => {
    setStore(fakeStore('S1', { disciplines: [] }));
    await render(<DisciplineScreen />);
    expect(screen.getByText('Discipline not found')).toBeTruthy();
    expect(screen.queryByTestId('course-description-full')).toBeNull();
  });
});

describe('AC 4: plain 2-line preview on the card', () => {
  it('shows the description without marks, cut at 2 lines, under the name and above the rating', async () => {
    setStore(fakeStore('S1', withReview));
    await render(<DisciplineCard discipline={D()} />);
    const preview = screen.getByTestId('course-description-preview');
    expect(preview).toHaveTextContent(RICH_PLAIN);
    expect(preview.props.numberOfLines).toBe(2);
    expect(screen.queryByRole('link')).toBeNull();
    const card = screen.getByRole('button');
    expect(card).toHaveTextContent(/^Math.*Bold and it item one.*4/);
  });

  it('the card that fits is one button with no label of its own (ARU-205); a tap opens the discipline', async () => {
    setStore(fakeStore('S1'));
    await render(<DisciplineCard discipline={D({ description: '**Short** one.' })} />);
    await measure(22, 22);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props.accessibilityLabel).toBeUndefined();
    expect(buttons[0]).toHaveTextContent(/Math/);
    expect(buttons[0]).toHaveTextContent(/Short one\./);
    await fireEvent.press(buttons[0]);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/disciplines/[id]', params: { id: 'D1' } });
  });

  it.each([[''], [undefined], ['** **'], ['  \n']])('description %p: no preview, no button, the card as before', async (description) => {
    setStore(fakeStore('T', withReview));
    await render(<DisciplineCard discipline={D({ description })} />);
    expect(screen.queryByTestId('course-description-preview', hidden)).toBeNull();
    expect(screen.queryByRole('button', showLabel)).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});

describe('AC 4a: Show description on the card', () => {
  it('shows only when the preview is cut short, and follows a new layout', async () => {
    setStore(fakeStore('S1'));
    await render(<DisciplineCard discipline={D()} />);
    expect(screen.queryByRole('button', showLabel)).toBeNull();
    await measure(44, 44.5);
    expect(screen.queryByRole('button', showLabel)).toBeNull();
    await measure(44, 110);
    expect(screen.getByRole('button', showLabel)).toBeTruthy();
    await measure(44, 44);
    expect(screen.queryByRole('button', showLabel)).toBeNull();
  });

  it('ARU-200: appears on first load, whichever layout event comes first', async () => {
    setStore(fakeStore('S1'));
    await render(<DisciplineCard discipline={D()} />);
    await fireEvent(screen.getByTestId('course-description-measure', hidden), 'layout', layout(110));
    await fireEvent(screen.getByTestId('course-description-preview', hidden), 'layout', layout(44));
    expect(screen.getByRole('button', showLabel)).toBeTruthy();
  });

  it('opens the pop-up with the name as heading and the formatted text; the discipline does not open', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    setStore(fakeStore('S1'));
    await render(<DisciplineCard discipline={D()} />);
    await measure(44, 110);
    await fireEvent.press(screen.getByRole('button', showLabel));
    expect(router.push).not.toHaveBeenCalled();
    const dialog = within(screen.getByTestId('course-description-dialog'));
    expect(dialog.getByRole('header')).toHaveTextContent('Math');
    expect(dialog.getByText('Bold')).toBeTruthy();
    expect(dialog.queryByText(/\*\*/)).toBeNull();
    // A link tap opens the browser and the pop-up stays.
    await fireEvent.press(dialog.getByRole('link', { name: 'Docs' }));
    expect(open).toHaveBeenCalledWith('https://example.com');
    expect(isOpen()).toBe(true);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('Close, a tap outside and Android back / Escape close it', async () => {
    setStore(fakeStore('S1'));
    await render(<DisciplineCard discipline={D()} />);
    await measure(44, 110);
    const show = () => fireEvent.press(screen.getByRole('button', showLabel));
    await show();
    await fireEvent.press(screen.getByTestId('course-description-close'));
    expect(isOpen()).toBe(false);
    await show();
    await fireEvent.press(screen.getByTestId('course-description-backdrop', hidden));
    expect(isOpen()).toBe(false);
    await show();
    await act(async () => modalHandlers().onRequestClose());
    expect(isOpen()).toBe(false);
    expect(router.push).not.toHaveBeenCalled();
  });

  it('the rest of the card still opens the discipline: the top button, and the rating by touch', async () => {
    const onOpen = jest.fn();
    setStore(fakeStore('S1', withReview));
    await render(<DisciplineCard discipline={D()} onOpen={onOpen} />);
    await measure(44, 110);
    await fireEvent.press(screen.getByTestId('discipline-card-open'));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/disciplines/[id]', params: { id: 'D1' } });
    expect(onOpen).toHaveBeenCalledTimes(1);
    // A second tap right away is ignored (the tap guard).
    await fireEvent.press(screen.getByTestId('discipline-card-open'));
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('screen readers: the top button reads the whole card (name, Hidden, plain preview, rating); the button is "Show description"', async () => {
    setStore(fakeStore('T', withReview));
    await render(<DisciplineCard discipline={D({ hidden: true })} />);
    await measure(44, 110);
    const top = screen.getByTestId('discipline-card-open');
    const label = top.props.accessibilityLabel as string;
    expect(label.startsWith(`Math, Hidden, ${RICH_PLAIN}, `)).toBe(true);
    expect(label).toMatch(/4/);
    expect(label).not.toMatch(/\*\*|_it_/);
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(2);
    expect(screen.getByRole('button', showLabel).props.accessibilityLabel).toBe('Show description');
  });

  it('web keyboard (ARU-201 / 204 / 205): the card is no Tab stop and has no role; the only stops are the open button and Show description', async () => {
    setStore(fakeStore('S1', withReview));
    const { container } = await render(<DisciplineCard discipline={D()} />);
    await measure(44, 110);
    const all = clickables(container as unknown as Node);
    // The card, the open button, Show description and the rating row.
    expect(all).toHaveLength(4);
    const stops = all.filter(isStop);
    expect(stops).toHaveLength(2);
    for (const stop of stops) {
      expect(stop.props.role ?? stop.props.accessibilityRole).toBe('button');
      expect(stop.props['aria-label'] ?? stop.props.accessibilityLabel).toBeTruthy();
    }
    const card = all[0];
    expect(card.props.tabIndex).toBe(-1);
    expect(card.props.role).toBeUndefined();
    expect(card.props.accessibilityRole).toBeUndefined();
  });

  it('with no rating there is no silent row at all', async () => {
    setStore(fakeStore('S1'));
    const { container } = await render(<DisciplineCard discipline={D()} />);
    await measure(44, 110);
    expect(clickables(container as unknown as Node)).toHaveLength(3);
  });

  it('Russian: «Показать описание» and «Закрыть»', async () => {
    setStore(fakeStore('S1', { currentUser: { ...users.S1, language: 'ru' } }));
    await render(
      <LanguageProvider>
        <DisciplineCard discipline={D()} />
      </LanguageProvider>,
    );
    await act(async () => {});
    await measure(44, 110);
    await fireEvent.press(screen.getByRole('button', { name: 'Показать описание' }));
    expect(screen.getByText('Закрыть')).toBeTruthy();
  });
});
