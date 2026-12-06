// ARU-195 QA: link safety, raw HTML, old plain descriptions, the limit at 9,999 / 10,000 / 10,001 on New course,
// Russian texts, roles, a failed save, and very long or malformed markup. The dev's own tests are in
// aru195-course-description-formatting.test.tsx.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import CourseDetailScreen from '@/app/courses/[id]';
import EditCourseScreen from '@/app/courses/[id]/edit';
import NewCourseScreen from '@/app/courses/new';
import { CourseCard } from '@/components/CourseCard';
import { I18nContext, make } from '@/i18n/context';
import { font } from '@/lib/fonts';
import { isWebUrl, markdownToPlainText, parseMarkdown } from '@/lib/markdown';
import type { Course } from '@/lib/types';

import { courseA, fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';
import { fieldText, GAP, pieceFont } from './helpers/richField';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const ru = (ui: ReactElement) => <I18nContext.Provider value={make('ru')}>{ui}</I18nContext.Provider>;
const hidden = { includeHiddenElements: true };
const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });
async function measure(clamped: number, full: number) {
  await fireEvent(screen.getByTestId('course-description-preview', hidden), 'layout', layout(clamped));
  await fireEvent(screen.getByTestId('course-description-measure', hidden), 'layout', layout(full));
}
const isDisabled = (el: { props: { accessibilityState?: { disabled?: boolean } } }) => !!el.props.accessibilityState?.disabled;
const withDescription = (description: string): Course => ({ ...courseA, description });
const TOO_LONG = 'Description can be at most 10,000 characters.';

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('AC 2: only http / https links can be opened', () => {
  const UNSAFE = [
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'sham://courses/A',
    'exp://127.0.0.1:8081',
    'intent://scan/#Intent;scheme=zxing;end',
    'tel:123',
    'mailto:a@b.kz',
    'ftp://example.com',
    '//example.com',
    'example.com',
    'vbscript:msgbox(1)',
    ' https://example.com',
    'https:example.com',
    'http:/example.com',
  ];

  it.each(UNSAFE)('%s is not a web link', (url) => {
    expect(isWebUrl(url) && !/^\s/.test(url)).toBe(false);
    const blocks = parseMarkdown(`[tap me](${url})`);
    expect(JSON.stringify(blocks)).not.toContain('"type":"link"');
  });

  it('details and the pop-up show unsafe links as typed text; only the https and http links are links', async () => {
    const text = `${UNSAFE.map((u, i) => `[bad${i}](${u})`).join(' ')} [good](https://example.com/a) [plain](http://example.com)\n\n${'Filler. '.repeat(40)}`;
    setStore(fakeStore('S2', { courses: [withDescription(text)] }));
    const details = await render(<CourseDetailScreen />);
    expect(screen.getAllByRole('link').map((l) => l.props.children)).toEqual(['good', 'plain']);
    expect(screen.getByText(/\[bad0\]\(javascript:alert\(1\)\)/)).toBeTruthy();
    await details.unmount();

    await render(<CourseCard course={withDescription(text)} />);
    await measure(44, 400);
    await fireEvent.press(screen.getByRole('button', { name: 'Show description' }));
    const full = within(screen.getByTestId('course-description-full'));
    expect(full.getAllByRole('link').map((l) => l.props.children)).toEqual(['good', 'plain']);
  });
});

describe('Raw HTML is text, never markup', () => {
  const HTML = '<b>bold?</b> <img src=x onerror=alert(1)> <a href="https://example.com">click</a> &lt;i&gt;';

  it('shows the tags as typed on details, on the card and in the pop-up, with no link', async () => {
    setStore(fakeStore('S2', { courses: [withDescription(HTML)] }));
    const details = await render(<CourseDetailScreen />);
    expect(screen.getByText(HTML)).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
    await details.unmount();

    await render(<CourseCard course={withDescription(HTML)} />);
    expect(screen.getByTestId('course-description-preview', hidden)).toHaveTextContent(HTML);
    await measure(44, 110);
    await fireEvent.press(screen.getByRole('button', { name: 'Show description' }));
    expect(within(screen.getByTestId('course-description-full')).getByText(HTML)).toBeTruthy();
  });
});

describe('AC 7: descriptions saved before this story', () => {
  it.each([
    'Price: 5 * 3 * 2 = 30',
    'C# and F# for beginners, 50% off',
    '# not a heading',
    'See [chapter 2] and (notes)',
    '2 < 3 > 1 & "quotes"',
    'a_b',
    'Stars: * * *',
  ])('"%s" reads the same on details and on the card', async (text) => {
    setStore(fakeStore('S2', { courses: [withDescription(text)] }));
    const details = await render(<CourseDetailScreen />);
    expect(screen.getByTestId('markdown')).toHaveTextContent(text, { exact: true });
    await details.unmount();
    await render(<CourseCard course={withDescription(text)} />);
    expect(screen.getByTestId('course-description-preview', hidden)).toHaveTextContent(text, { exact: true });
  });

  // Reproduction for the bug "underscores inside words disappear" (found in ARU-195 QA): fails until it is decided.
  it.each([
    'Use snake_case_names here',
    'Join https://t.me/sham_school_bot today',
    'Open __init__.py first',
    'Write to maths_club_2026@example.kz',
  ])('underscores inside a word stay: "%s" reads the same on details and on the card', async (text) => {
    setStore(fakeStore('S2', { courses: [withDescription(text)] }));
    const details = await render(<CourseDetailScreen />);
    expect(screen.getByTestId('markdown')).toHaveTextContent(text, { exact: true });
    await details.unmount();
    await render(<CourseCard course={withDescription(text)} />);
    expect(screen.getByTestId('course-description-preview', hidden)).toHaveTextContent(text, { exact: true });
  });

  it('keeps line breaks, and several blank lines show as one paragraph gap', async () => {
    setStore(fakeStore('S2', { courses: [withDescription('One\nTwo\n\n\n\nThree')] }));
    await render(<CourseDetailScreen />);
    expect(screen.getByText('One\nTwo')).toBeTruthy();
    expect(screen.getByText('Three')).toBeTruthy();
    expect(parseMarkdown('One\nTwo\n\n\n\nThree')).toHaveLength(2);
  });

  it('unclosed marks show as typed on the card, on details and in the pop-up', async () => {
    const text = `**bold with no end and _italic with no end ${'and more words '.repeat(20)}`.trim();
    setStore(fakeStore('S2', { courses: [withDescription(text)] }));
    const details = await render(<CourseDetailScreen />);
    expect(screen.getByText(text)).toBeTruthy();
    await details.unmount();
    await render(<CourseCard course={withDescription(text)} />);
    expect(screen.getByTestId('course-description-preview', hidden)).toHaveTextContent(text, { exact: true });
    await measure(44, 200);
    await fireEvent.press(screen.getByRole('button', { name: 'Show description' }));
    expect(within(screen.getByTestId('course-description-full')).getByText(text)).toBeTruthy();
  });
});

describe('AC 4 / AC 5: the card button keeps its exact label (ARU-194)', () => {
  const rich = withDescription(`**Bold** _it_ [Docs](https://example.com) ${'word '.repeat(60)}`);

  it.each([
    ['English', 'Show description', (ui: ReactElement) => ui],
    ['Russian', 'Показать описание', ru],
  ] as const)('%s: "%s", also for screen readers, only when the plain preview is cut short', async (_, label, wrap) => {
    setStore(fakeStore('N'));
    await render(wrap(<CourseCard course={rich} />));
    await measure(44, 44);
    expect(screen.queryByTestId('course-show-description')).toBeNull();
    await measure(44, 132);
    const button = screen.getByTestId('course-show-description');
    expect(button.props.accessibilityLabel).toBe(label);
    expect(within(button).getByText(label)).toBeTruthy();
    expect(screen.getByTestId('course-description-preview', hidden).props.numberOfLines).toBe(2);
  });
});

describe('AC 8: the limit on New course', () => {
  const field = () => screen.getByTestId('new-course-description');
  async function open(wrap: (ui: ReactElement) => ReactElement = (ui) => ui) {
    const s = fakeStore('M');
    setStore(s);
    await render(wrap(<NewCourseScreen />));
    return s;
  }

  it('9,999 fits with no message; 10,000 fits and the counter is at the limit; 10,001 keeps 10,000 with the message', async () => {
    await open();
    await fireEvent.changeText(field(), 'a'.repeat(8_999));
    expect(screen.queryByText(/\/ 10,000/)).toBeNull();
    await fireEvent.changeText(field(), 'a'.repeat(9_999));
    expect(field().props.value).toHaveLength(9_999);
    expect(screen.getByText('9,999 / 10,000')).toBeTruthy();
    expect(screen.queryByText(TOO_LONG)).toBeNull();
    await fireEvent.changeText(field(), 'a'.repeat(10_000));
    expect(field().props.value).toHaveLength(10_000);
    expect(screen.getByText('10,000 / 10,000')).toBeTruthy();
    await fireEvent.changeText(field(), 'a'.repeat(10_001));
    expect(field().props.value).toHaveLength(10_000);
    expect(screen.getByText(TOO_LONG)).toBeTruthy();
    expect(screen.queryByText(/Notes can be at most/)).toBeNull();
  });

  it('a paste past the limit keeps what fits; marks, spaces and line breaks count', async () => {
    await open();
    await fireEvent.changeText(field(), `${'a'.repeat(9_990)}${'P'.repeat(30)}`);
    expect(field().props.value).toBe(`${'a'.repeat(9_990)}${'P'.repeat(10)}`);
    expect(screen.getByText(TOO_LONG)).toBeTruthy();
    // ARU-250 AC 6 / AC 10: a line typed starting with "- " is saved escaped ("\\- ", 3 characters), and the escape
    // counts. 9,993 letters + "**" (unpaired, not escaped) + " " + "\n" + "\\- " = 10,000: fits exactly; one more
    // character doesn't.
    const exact = `**${'a'.repeat(9_993)} \n- `;
    await fireEvent.changeText(field(), '');
    await fireEvent.changeText(field(), exact);
    expect(field().props.value).toBe(exact);
    await fireEvent.changeText(field(), `${exact}x`);
    expect(field().props.value).toBe(exact);
  });

  it('a toolbar button that would pass the limit changes nothing; Create still saves the 10,000 characters', async () => {
    const s = await open();
    await fireEvent.changeText(screen.getByPlaceholderText('e.g. Algebra — Grade 7'), 'Geo');
    await fireEvent.changeText(field(), 'a'.repeat(9_999));
    await fireEvent(field(), 'selectionChange', { nativeEvent: { selection: { start: 0, end: 4 } } });
    await fireEvent.press(screen.getByRole('button', { name: 'Italic' }));
    expect(field().props.value).toBe('a'.repeat(9_999));
    expect(screen.getByText(TOO_LONG)).toBeTruthy();
    await fireEvent.changeText(field(), 'a'.repeat(10_000));
    expect(isDisabled(screen.getByRole('button', { name: 'Create course' }))).toBe(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Create course' }));
    await waitFor(() =>
      expect(s.addCourse).toHaveBeenCalledWith(expect.objectContaining({ description: 'a'.repeat(10_000) })),
    );
  });

  it('AC 10: in Russian the toolbar, the label, the counter and the limit message are Russian', async () => {
    await open(ru);
    for (const name of ['Жирный', 'Курсив', 'Маркированный список', 'Нумерованный список']) {
      expect(screen.getByRole('button', { name })).toBeTruthy();
    }
    expect(screen.getByText('Описание (необязательно)')).toBeTruthy();
    expect(screen.getByLabelText('Описание (необязательно)').props.testID).toBe('new-course-description');
    await fireEvent.changeText(field(), 'я'.repeat(9_000));
    expect(screen.getByText(/^9\s000 \/ 10\s000$/)).toBeTruthy();
    await fireEvent.changeText(field(), 'я'.repeat(10_001));
    expect(field().props.value).toHaveLength(10_000);
    expect(screen.getByText(/^Описание может быть не длиннее 10\s000 символов\.$/)).toBeTruthy();
    expect(screen.queryByText(/Заметки/)).toBeNull();
  });
});

describe('AC 1 / AC 9: who gets the editor, and a failed save', () => {
  const A = withDescription('Equations');

  it('the teacher gets the toolbar on a course they do not own; another mentor and a student get no field', async () => {
    setStore(fakeStore('T', { courses: [A] }));
    const teacher = await render(<EditCourseScreen />);
    expect(screen.getByRole('button', { name: 'Bold' })).toBeTruthy();
    expect(screen.getByLabelText('Description (optional)')).toBeTruthy();
    await teacher.unmount();
    setStore(fakeStore('N', { courses: [A] }));
    const other = await render(<EditCourseScreen />);
    expect(screen.queryByTestId('edit-course-description')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bold' })).toBeNull();
    await other.unmount();
    setStore(fakeStore('S1', { courses: [A], courseMembers: [member('A', 'S1')] }));
    await render(<EditCourseScreen />);
    expect(screen.queryByTestId('edit-course-description')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bold' })).toBeNull();
  });

  it('a student never sees the field on New course', async () => {
    setStore(fakeStore('S1'));
    await render(<NewCourseScreen />);
    expect(screen.queryByTestId('new-course-description')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bold' })).toBeNull();
  });

  it('a failed save keeps the typed text and its marks, shows the error and enables the field again', async () => {
    const s = fakeStore('M', {
      courses: [A],
      setCourseDescription: jest.fn(async () => {
        throw new Error('Network request failed');
      }),
    });
    setStore(s);
    await render(<EditCourseScreen />);
    // ARU-250 AC 6: marks typed by hand are plain characters now, so the bold and the bullet come from the toolbar.
    const desc = () => screen.getByTestId('edit-course-description');
    const select = (start: number, end = start) =>
      fireEvent(desc(), 'selectionChange', { nativeEvent: { selection: { start, end } } });
    await fireEvent.changeText(desc(), '  New text\nitem  ');
    await select(2, 5);
    await fireEvent.press(screen.getByRole('button', { name: 'Bold' }));
    await select(12);
    await fireEvent.press(screen.getByRole('button', { name: 'Bulleted list' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(s.setCourseDescription).toHaveBeenCalledWith('A', '**New** text\n- item'));
    await waitFor(() => expect(desc().props.editable).toBe(true));
    // The field still shows the typed text with its formatting (bold, bullet), untrimmed.
    expect(fieldText(desc())).toBe(`  New text\n•${GAP}item  `);
    expect(pieceFont(desc(), 'New')).toBe(font(600).fontFamily);
    expect(isDisabled(screen.getByRole('button', { name: 'Bold' }))).toBe(false);
    expect(isDisabled(screen.getByRole('button', { name: 'Save' }))).toBe(false);
  });
});

describe('Very long or malformed markup', () => {
  const CASES: [string, string][] = [
    ['10,000 opening brackets', '['.repeat(10_000)],
    ['10,000 stars', '*'.repeat(10_000)],
    ['10,000 underscores', '_'.repeat(10_000)],
    ['unclosed bold and italic, repeated', '**a _b '.repeat(1_428)],
    ['unclosed links, repeated', '[a](https://'.repeat(833)],
    ['one 10,000-character word', 'x'.repeat(10_000)],
    ['5,000 empty list lines', '- \n'.repeat(3_333)],
    ['nested marks', `${'**_'.repeat(1_600)}x${'_**'.repeat(1_600)}`],
  ];

  it.each(CASES)('%s: parses quickly and never throws', (_, text) => {
    const started = Date.now();
    expect(() => parseMarkdown(text)).not.toThrow();
    expect(typeof markdownToPlainText(text)).toBe('string');
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it.each(CASES)('%s: the card, the pop-up and course details render', async (_, text) => {
    setStore(fakeStore('S2', { courses: [withDescription(text)] }));
    const details = await render(<CourseDetailScreen />);
    expect(screen.getByText('Algebra')).toBeTruthy();
    await details.unmount();
    await render(<CourseCard course={withDescription(text)} />);
    expect(screen.getByText('Algebra')).toBeTruthy();
    if (screen.queryByTestId('course-description-preview', hidden)) {
      expect(screen.getByTestId('course-description-preview', hidden).props.numberOfLines).toBe(2);
      await measure(44, 4_000);
      await fireEvent.press(screen.getByRole('button', { name: 'Show description' }));
      expect(screen.getByTestId('course-description-dialog')).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    }
  });
});
