// ARU-250 QA on the screens: the new editor in meeting notes, Blog (new post, comments) and descriptions.
// AC 7 (no edit, no rewrite, no discard warning), AC 5 (saved text reads back the same), AC 6 on a screen.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { usePreventRemove } from 'expo-router';

import MeetingNotesScreen from '@/app/courses/[id]/meetings/[meetingId]/notes';
import NewMaterialScreen from '@/app/materials/new';
import { markdownToPlainText } from '@/lib/markdown';
import type { Meeting, MeetingListenerNote } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';
import { fieldText, GAP } from './helpers/richField';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const HOUR = 60 * 60 * 1000;
const CN: Meeting = {
  id: 'CN',
  courseId: 'A',
  startsAt: new Date(Date.now() - 60 * HOUR).toISOString(),
  topic: 'Topic CN',
  status: 'completed',
  createdById: 'M',
  createdAt: new Date(Date.now() - 100 * HOUR).toISOString(),
};
const OLD_FORMAT = '* a\n• b\n3) c\n***both*** **bo*ld***\n_Source: [site](https://example.com)_ snake_case';
const note = (body: string): MeetingListenerNote => ({
  id: 'nM',
  meetingId: 'CN',
  courseId: 'A',
  authorId: 'M',
  body,
  createdAt: '2026-10-20T10:00:00.000Z',
  updatedAt: '2026-10-20T10:00:00.000Z',
  isPublic: true,
});

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(params, { id: 'A', meetingId: 'CN', edit: '1' });
});

describe('AC 7 on meeting notes: an old-format note opened and left unedited', () => {
  it.each(['M', 'T'] as const)('%s: opens formatted, no discard warning, Save stays off after moving the cursor and pressing tools at it', async (who) => {
    const store = fakeStore(who, { courseMembers: [member('A', 'S1')], meetings: [CN], meetingListenerNotes: [{ ...note(OLD_FORMAT), authorId: who }] });
    setStore(store);
    await render(<MeetingNotesScreen />);
    const input = screen.getByLabelText('Notes');
    const s = fieldText(input);
    expect(s.split('\n').slice(0, 3)).toEqual([`•${GAP}a`, `•${GAP}b`, `3.${GAP}c`]);
    expect(s).not.toMatch(/\*|\\|\]\(/);
    await fireEvent(input, 'selectionChange', { nativeEvent: { selection: { start: 3, end: 3 } } });
    await fireEvent.press(screen.getByRole('button', { name: 'Bold' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Bold' }));
    expect(jest.mocked(usePreventRemove)).toHaveBeenLastCalledWith(false, expect.any(Function));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    expect(store.saveMyMeetingNotes).not.toHaveBeenCalled();
  });

  it('one edit: saved text reads the same as before apart from the edit', async () => {
    const store = fakeStore('M', { courseMembers: [member('A', 'S1')], meetings: [CN], meetingListenerNotes: [note(OLD_FORMAT)] });
    setStore(store);
    await render(<MeetingNotesScreen />);
    const input = screen.getByLabelText('Notes');
    const s = fieldText(input);
    await fireEvent(input, 'selectionChange', { nativeEvent: { selection: { start: s.length, end: s.length } } });
    await fireEvent.changeText(input, `${s}!`);
    expect(jest.mocked(usePreventRemove)).toHaveBeenLastCalledWith(true, expect.any(Function));
    await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
    const saved = jest.mocked(store.saveMyMeetingNotes).mock.calls[0][1] as string;
    expect(markdownToPlainText(saved)).toBe(`${markdownToPlainText(OLD_FORMAT)}!`);
  });
});

describe('AC 6 on Share material (Blog post)', () => {
  it.each(['T', 'M'] as const)('%s types "5 * 3 = 15, snake_case, **не жирный**" and a line "- not a list": the post body reads back exactly', async (who) => {
    const store = fakeStore(who);
    setStore(store);
    await render(<NewMaterialScreen />);
    const typed = '5 * 3 = 15, snake_case, **не жирный**\n- not a list';
    await fireEvent.changeText(screen.getByLabelText('Content'), typed);
    expect(fieldText(screen.getByLabelText('Content'))).toBe(typed);
    await fireEvent.press(screen.getByRole('button', { name: 'Publish' }));
    const body = jest.mocked(store.addMaterial).mock.calls[0][0].body as string;
    expect(markdownToPlainText(body)).toBe(typed.replace('\n', ' '));
    expect(body).not.toContain('5 \\* 3');
  });
});
