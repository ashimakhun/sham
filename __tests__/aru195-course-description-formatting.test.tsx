// ARU-195: course descriptions get the meeting-notes formatting (bold, italic, lists, links) on New course and Edit
// course, show formatted on course details and in the Show description pop-up, and as plain text on the card.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Linking } from 'react-native';

import CourseDetailScreen from '@/app/courses/[id]';
import EditCourseScreen from '@/app/courses/[id]/edit';
import NewCourseScreen from '@/app/courses/new';
import { CourseCard } from '@/components/CourseCard';
import { MarkdownEditor } from '@/components/MarkdownEditor';
import { font } from '@/lib/fonts';
import { COURSE_DESCRIPTION_MAX, counterFrom, NOTES_COUNTER_FROM, NOTES_MAX } from '@/lib/markdown';
import type { Course } from '@/lib/types';

import { courseA, fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';
import { fieldText, GAP, pieceFont } from './helpers/richField';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const RICH = '**Bold** and _it_\n- item one\n- item two\n[Docs](https://example.com) [bad](javascript:alert(1))';
const RICH_PLAIN = 'Bold and it item one item two Docs [bad](javascript:alert(1))';
const hidden = { includeHiddenElements: true };
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
async function measure(clamped: number, full: number) {
  await fireEvent(screen.getByTestId('course-description-preview', hidden), 'layout', layout(clamped));
  await fireEvent(screen.getByTestId('course-description-measure', hidden), 'layout', layout(full));
}
const isDisabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) => !!el.props.accessibilityState?.disabled;
const tool = (name: string) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('AC 1 / AC 8 / AC 9: Edit course', () => {
  const A: Course = { ...courseA, description: 'Equations' };
  const store = (over = {}) => fakeStore('M', { courses: [A], ...over });

  it('has the notes toolbar; the field is named "Description (optional)", not "Notes"', async () => {
    setStore(store());
    await render(<EditCourseScreen />);
    for (const name of ['Bold', 'Italic', 'Bulleted list', 'Numbered list']) expect(tool(name)).toBeTruthy();
    expect(screen.getByText('Description (optional)')).toBeTruthy();
    expect(screen.getByLabelText('Description (optional)').props.testID).toBe('edit-course-description');
    expect(screen.queryByLabelText('Notes')).toBeNull();
  });

  it('Bold wraps the selection and Save stores the marks', async () => {
    const s = store();
    setStore(s);
    await render(<EditCourseScreen />);
    const field = screen.getByTestId('edit-course-description');
    await fireEvent(field, 'selectionChange', { nativeEvent: { selection: { start: 0, end: 9 } } });
    await fireEvent.press(tool('Bold'));
    // ARU-250 AC 1: the field shows the word bold with no asterisks; Save stores the marks.
    expect(fieldText(screen.getByTestId('edit-course-description'))).toBe('Equations');
    expect(pieceFont(screen.getByTestId('edit-course-description'), 'Equations')).toBe(font(600).fontFamily);
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(s.setCourseDescription).toHaveBeenCalledWith('A', '**Equations**'));
  });

  it('typing past 10,000 keeps what fits and shows the course message; the counter shows from 9,000', async () => {
    setStore(store());
    await render(<EditCourseScreen />);
    await fireEvent.changeText(screen.getByTestId('edit-course-description'), 'a'.repeat(9_000));
    expect(screen.getByText('9,000 / 10,000')).toBeTruthy();
    await fireEvent.changeText(screen.getByTestId('edit-course-description'), 'a'.repeat(10_005));
    expect(screen.getByTestId('edit-course-description').props.value).toHaveLength(10_000);
    expect(screen.getByText('Description can be at most 10,000 characters.')).toBeTruthy();
    expect(screen.queryByText(/Notes can be at most/)).toBeNull();
  });

  it('a toolbar button that would pass the limit changes nothing and shows the message', async () => {
    setStore(store({ courses: [{ ...A, description: 'a'.repeat(9_999) }] }));
    await render(<EditCourseScreen />);
    await fireEvent(screen.getByTestId('edit-course-description'), 'selectionChange', {
      nativeEvent: { selection: { start: 0, end: 3 } },
    });
    await fireEvent.press(tool('Bold'));
    expect(screen.getByTestId('edit-course-description').props.value).toHaveLength(9_999);
    expect(screen.getByText('Description can be at most 10,000 characters.')).toBeTruthy();
  });

  it('an older description over the limit opens whole, can only shrink, and Save waits until it fits', async () => {
    setStore(store({ courses: [{ ...A, description: 'a'.repeat(10_500) }] }));
    await render(<EditCourseScreen />);
    const field = () => screen.getByTestId('edit-course-description');
    expect(field().props.value).toHaveLength(10_500);
    await fireEvent.changeText(field(), 'a'.repeat(10_501));
    expect(field().props.value).toHaveLength(10_500);
    await fireEvent.changeText(field(), 'a'.repeat(10_200));
    expect(field().props.value).toHaveLength(10_200);
    expect(isDisabled(screen.getByRole('button', { name: 'Save' }))).toBe(true);
    await fireEvent.changeText(field(), 'a'.repeat(10_000));
    expect(isDisabled(screen.getByRole('button', { name: 'Save' }))).toBe(false);
  });

  it('while saving, the field and every toolbar button are disabled', async () => {
    let finish: () => void = () => {};
    const s = store({ setCourseDescription: jest.fn(() => new Promise<void>((r) => (finish = r))) });
    setStore(s);
    await render(<EditCourseScreen />);
    await fireEvent.changeText(screen.getByTestId('edit-course-description'), 'New text');
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByTestId('edit-course-description').props.editable).toBe(false));
    for (const name of ['Bold', 'Italic', 'Bulleted list', 'Numbered list']) expect(isDisabled(tool(name))).toBe(true);
    await act(async () => finish());
  });
});

describe('AC 1 / AC 10: New course', () => {
  it('has the toolbar and creates the course with the marks', async () => {
    const s = fakeStore('M');
    setStore(s);
    await render(<NewCourseScreen />);
    expect(tool('Bulleted list')).toBeTruthy();
    expect(screen.getByLabelText('Description (optional)').props.testID).toBe('new-course-description');
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. Algebra — Grade 7'), 'Geo');
    await fireEvent.changeText(screen.getByTestId('new-course-description'), 'Shapes');
    await fireEvent(screen.getByTestId('new-course-description'), 'selectionChange', {
      nativeEvent: { selection: { start: 0, end: 0 } },
    });
    await fireEvent.press(tool('Bulleted list'));
    // ARU-250 AC 2: the field shows a bullet, with no `- ` typed into the text; the course is created with it.
    expect(fieldText(screen.getByTestId('new-course-description'))).toBe(`•${GAP}Shapes`);
    await fireEvent.press(screen.getByRole('button', { name: 'Create course' }));
    await waitFor(() =>
      expect(s.addCourse).toHaveBeenCalledWith(expect.objectContaining({ title: 'Geo', description: '- Shapes' })),
    );
  });
});

describe('AC 2 / AC 3: course details', () => {
  it.each([
    ['a listener student', 'S1'],
    ['a non-listener student (summary only)', 'S2'],
    ['the owner', 'M'],
  ] as const)('%s sees bold, a list and a tappable https link; other links stay plain text', async (_, who) => {
    setStore(fakeStore(who, { courses: [{ ...courseA, description: RICH }], courseMembers: [member('A', 'S1')] }));
    await render(<CourseDetailScreen />);
    const md = screen.getByTestId('markdown');
    expect(within(md).getByText('Bold')).toBeTruthy();
    expect(within(md).getByText('item one')).toBeTruthy();
    expect(within(md).queryByText(/\*\*/)).toBeNull();
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await fireEvent.press(within(md).getByRole('link', { name: 'Docs' }));
    expect(open).toHaveBeenCalledWith('https://example.com');
    expect(within(md).queryByRole('link', { name: 'bad' })).toBeNull();
  });

  it('AC 7: an old plain description renders as before', async () => {
    setStore(fakeStore('M', { courses: [{ ...courseA, description: 'Line one\nLine two' }] }));
    await render(<CourseDetailScreen />);
    expect(screen.getByText('Line one\nLine two')).toBeTruthy();
  });
});

describe('AC 4 / AC 5 / AC 6: card and pop-up', () => {
  const rich: Course = { ...courseA, description: RICH };

  it('the card preview is plain text, with no marks, also for screen readers', async () => {
    setStore(fakeStore('N'));
    await render(<CourseCard course={rich} />);
    expect(screen.getByTestId('course-description-preview', hidden)).toHaveTextContent(RICH_PLAIN);
    expect(screen.getByTestId('course-description-measure', hidden)).toHaveTextContent(RICH_PLAIN);
    expect(screen.queryByRole('link', hidden)).toBeNull();
    await measure(44, 110);
    const label = screen.getByTestId('course-card-open').props.accessibilityLabel as string;
    expect(label).toContain('Bold and it item one item two Docs');
    expect(label).not.toContain('**');
  });

  it('a short plain preview: no Show description button, even with several list items', async () => {
    setStore(fakeStore('N'));
    await render(<CourseCard course={{ ...courseA, description: '- a\n- b\n- c\n- d\n- e' }} />);
    expect(screen.getByTestId('course-description-preview', hidden)).toHaveTextContent('a b c d e');
    await measure(22, 22);
    expect(screen.queryByRole('button', { name: 'Show description' })).toBeNull();
  });

  it('a description of only marks shows no preview and no button', async () => {
    setStore(fakeStore('N'));
    await render(<CourseCard course={{ ...courseA, description: '- \n- ' }} />);
    expect(screen.queryByTestId('course-description-preview', hidden)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show description' })).toBeNull();
  });

  it('the pop-up shows it formatted; tapping a link opens it and keeps the pop-up open', async () => {
    setStore(fakeStore('N'));
    await render(<CourseCard course={rich} />);
    await measure(44, 110);
    await fireEvent.press(screen.getByRole('button', { name: 'Show description' }));
    const full = within(screen.getByTestId('course-description-full'));
    expect(full.getByText('Bold')).toBeTruthy();
    expect(full.queryByText(/\*\*/)).toBeNull();
    const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await fireEvent.press(full.getByRole('link', { name: 'Docs' }));
    expect(open).toHaveBeenCalledWith('https://example.com');
    expect(screen.getByTestId('course-description-dialog')).toBeTruthy();
  });
});

describe('MarkdownEditor: notes and Share material unchanged', () => {
  it('the counter follows maxLength; at 10,000 it starts at 9,000 as before', () => {
    expect(counterFrom(NOTES_MAX)).toBe(NOTES_COUNTER_FROM);
    expect(COURSE_DESCRIPTION_MAX).toBe(10_000);
  });

  it('default editor still uses the notes label and message', async () => {
    let value = 'a'.repeat(9_999);
    const view = await render(<MarkdownEditor value={value} onChange={(t) => (value = t)} />);
    await fireEvent.changeText(screen.getByLabelText('Notes'), 'a'.repeat(10_001));
    await view.rerender(<MarkdownEditor value={value} onChange={(t) => (value = t)} />);
    expect(screen.getByText('Notes can be at most 10,000 characters.')).toBeTruthy();
    expect(screen.getByText('10,000 / 10,000')).toBeTruthy();
  });
});
