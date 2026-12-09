// ARU-226: comments on Blog posts. The post page lists them oldest first with an editor and Send; a comment's ⋯ menu
// has Edit / Delete / Report / Block by role; the Blog card shows a comment icon and count next to the like heart.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert } from 'react-native';

import MaterialsScreen from '@/app/(tabs)/materials';
import MaterialDetailScreen from '@/app/materials/[id]';
import ReportsScreen from '@/app/reports';
import { commentsLabel, commentsOf } from '@/components/MaterialComments';
import { I18nContext, make } from '@/i18n/context';
import { CONTENT_KINDS, isContentKind } from '@/lib/reports';
import { canDeleteComment, canEditComment } from '@/lib/roles';
import { colors } from '@/lib/theme';
import type { ContentReport, Material, MaterialComment } from '@/lib/types';

import { fakeStore, users } from './helpers/fakeStore';
import { params, refocus, setStore } from './helpers/mocks';
import { fieldText } from './helpers/richField';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

// Post A is by mentor M, post B by the teacher.
const A: Material = { id: 'A', teacherId: 'M', title: 'Post A', body: 'x', createdAt: '2026-10-20T10:00:00.000Z' };
const B: Material = { id: 'B', teacherId: 'T', title: 'Post B', body: 'y', createdAt: '2026-10-21T10:00:00.000Z' };
const comment = (id: string, authorId: string | null, minute: number, over: Partial<MaterialComment> = {}): MaterialComment => {
  const at = `2026-10-25T10:${String(minute).padStart(2, '0')}:00.000Z`;
  return { id, materialId: 'A', authorId, body: `Comment ${id}`, createdAt: at, updatedAt: at, ...over };
};
// On post A: by student S1, student S2, the teacher, and a deleted account.
const c1 = comment('c1', 'S1', 1);
const c2 = comment('c2', 'S2', 2);
const cT = comment('cT', 'T', 3);
const cGone = comment('cGone', null, 4);
const all = [c1, c2, cT, cGone];

type Over = Parameters<typeof fakeStore>[1];
const store = (who: keyof typeof users, materialComments: MaterialComment[] = all, over: Over = {}) =>
  fakeStore(who, { materials: [A, B], materialComments, ...over });
const ru = (ui: React.ReactElement) => <I18nContext.Provider value={make('ru')}>{ui}</I18nContext.Provider>;

const editor = () => screen.getByTestId('comment-editor');
const button = (name: string) => screen.getByRole('button', { name });
/** Opens a comment's ⋯ menu and returns the labels of its actions (without Cancel). */
async function menuOf(id: string) {
  await fireEvent.press(screen.getByTestId(`comment-menu-${id}`));
  const menu = screen.getByTestId('action-menu');
  return within(menu)
    .getAllByRole('button')
    .map((b) => b.props.accessibilityLabel as string)
    .filter((label) => label !== 'Cancel');
}
const pressAction = (name: string) =>
  fireEvent.press(within(screen.getByTestId('action-menu')).getByRole('button', { name }));
const confirmWith = (index: 0 | 1) =>
  jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => buttons?.[index]?.onPress?.());

beforeEach(() => {
  jest.clearAllMocks();
  jest.restoreAllMocks();
  params.id = 'A';
});

describe('helpers', () => {
  it('commentsOf: one post, oldest first', () => {
    const other = comment('z', 'S1', 0, { materialId: 'B' });
    expect(commentsOf('A', [cT, other, c2, c1]).map((c) => c.id)).toEqual(['c1', 'c2', 'cT']);
    expect(commentsOf('B', [cT, other]).map((c) => c.id)).toEqual(['z']);
  });

  it('the icon label: "Comments" at 0, then plurals in English and Russian', () => {
    expect(commentsLabel(0)).toBe('Comments');
    expect(commentsLabel(1)).toBe('1 comment');
    expect(commentsLabel(12)).toBe('12 comments');
    expect(commentsLabel(0, 'ru')).toBe('Комментарии');
    expect(commentsLabel(1, 'ru')).toBe('1 комментарий');
    expect(commentsLabel(3, 'ru')).toBe('3 комментария');
    expect(commentsLabel(12, 'ru')).toBe('12 комментариев');
  });

  it('AC 4: only the author edits; never a deleted account\'s comment', () => {
    expect(canEditComment(users.S1, c1)).toBe(true);
    for (const who of ['S2', 'M', 'T'] as const) expect(canEditComment(users[who], c1)).toBe(false);
    for (const who of ['S1', 'M', 'T'] as const) expect(canEditComment(users[who], cGone)).toBe(false);
    expect(canEditComment(null, c1)).toBe(false);
  });

  it('AC 5-7: the author, the post\'s author (teacher or mentor) and the teacher delete', () => {
    expect(canDeleteComment(users.S1, A, c1)).toBe(true); // own
    expect(canDeleteComment(users.S2, A, c1)).toBe(false);
    expect(canDeleteComment(users.N, A, c1)).toBe(false); // a mentor on someone else's post
    expect(canDeleteComment(users.M, A, c1)).toBe(true); // the post's author
    expect(canDeleteComment(users.M, A, cT)).toBe(true); // ...the teacher's comment too
    expect(canDeleteComment(users.M, B, c1)).toBe(false);
    expect(canDeleteComment(users.T, A, c1)).toBe(true);
    expect(canDeleteComment(users.T, A, cGone)).toBe(true);
    expect(canDeleteComment(users.M, A, cGone)).toBe(true);
    expect(canDeleteComment(users.S1, A, cGone)).toBe(false);
    // The post's author made student no longer moderates.
    expect(canDeleteComment({ ...users.M, role: 'student' }, A, c1)).toBe(false);
    expect(canDeleteComment(null, A, c1)).toBe(false);
  });

  it('AC 10: "blog_comment" is a report kind', () => {
    expect(CONTENT_KINDS).toContain('blog_comment');
    expect(isContentKind('blog_comment')).toBe(true);
  });
});

describe('AC 1: the Comments section', () => {
  it.each(['S1', 'M', 'T'] as const)('%s sees every comment oldest first, with name, date and time, and text', async (who) => {
    // Given out of order: the page sorts them.
    setStore(store(who, [cT, cGone, c1, c2]));
    await render(<MaterialDetailScreen />);
    const section = screen.getByTestId('comments');
    expect(within(section).getByRole('header', { name: 'Comments' })).toBeTruthy();
    const cards = within(section).getAllByTestId(/^comment-c/);
    expect(cards.map((c) => c.props.testID)).toEqual(['comment-c1', 'comment-c2', 'comment-cT', 'comment-cGone']);
    const first = within(screen.getByTestId('comment-c1'));
    expect(first.getByText('Student Sam')).toBeTruthy();
    expect(first.getByText(make('en').formatDateTime(c1.createdAt))).toBeTruthy();
    expect(first.getByText('Comment c1')).toBeTruthy();
    expect(first.queryByText(/^Edited/)).toBeNull();
    expect(screen.queryByText('No comments yet')).toBeNull();
  });

  it('the section sits below the post (ARU-249: no likers card in between)', async () => {
    setStore(store('S1', all, { materialLikes: [{ materialId: 'A', userId: 'S2', createdAt: '2026-10-25T09:00:00.000Z' }] }));
    await render(<MaterialDetailScreen />);
    const order = screen.getAllByTestId(/^(like-A|liked-by|comments)$/).map((n) => n.props.testID);
    expect(order).toEqual(['like-A', 'comments']);
  });

  it('the text is formatted like a Blog post (bold, list)', async () => {
    setStore(store('S1', [comment('f', 'S2', 1, { body: '**Bold** word\n- one\n- two' })]));
    await render(<MaterialDetailScreen />);
    const card = within(screen.getByTestId('comment-f'));
    expect(card.getByText('Bold')).toBeTruthy();
    expect(card.queryByText(/\*\*/)).toBeNull();
    expect(card.getByText('one')).toBeTruthy();
  });

  it('with no comments: "No comments yet" (and in Russian)', async () => {
    setStore(store('S1', []));
    const view = await render(<MaterialDetailScreen />);
    expect(screen.getByText('No comments yet')).toBeTruthy();
    await view.rerender(ru(<MaterialDetailScreen />));
    expect(screen.getByText('Комментариев пока нет')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Комментарии' })).toBeTruthy();
    expect(button('Отправить')).toBeDisabled();
  });

  it('a deleted account\'s comment is signed "Deleted account"; an edited one shows "Edited <date and time>"', async () => {
    const edited = comment('e', 'S2', 5, { updatedAt: '2026-10-26T12:30:00.000Z' });
    setStore(store('S1', [cGone, edited]));
    await render(<MaterialDetailScreen />);
    expect(within(screen.getByTestId('comment-cGone')).getByText('Deleted account')).toBeTruthy();
    expect(
      within(screen.getByTestId('comment-e')).getByText(`Edited ${make('en').formatDateTime(edited.updatedAt)}`),
    ).toBeTruthy();
  });

  it('comments of other posts are not listed', async () => {
    setStore(store('S1', [c1, comment('other', 'S2', 2, { materialId: 'B' })]));
    await render(<MaterialDetailScreen />);
    expect(screen.getByTestId('comment-c1')).toBeTruthy();
    expect(screen.queryByTestId('comment-other')).toBeNull();
  });

  it('comments are fetched again whenever the page opens; pull to refresh reloads everything', async () => {
    const s = store('S1');
    setStore(s);
    await render(<MaterialDetailScreen />);
    expect(s.refreshMaterialComments).toHaveBeenCalledTimes(1);
    await refocus();
    expect(s.refreshMaterialComments).toHaveBeenCalledTimes(2);
    const form = screen.getByTestId('keyboard-form');
    await act(async () => {
      await form.props.refreshControl.props.onRefresh();
    });
    expect(s.refresh).toHaveBeenCalledTimes(1);
  });

  it('a post deleted while open shows the "not found" state', async () => {
    setStore(store('S1'));
    const view = await render(<MaterialDetailScreen />);
    setStore(fakeStore('S1', { materials: [B], materialComments: all }));
    await view.rerender(<MaterialDetailScreen />);
    expect(screen.getByText('Material not found')).toBeTruthy();
    expect(screen.queryByTestId('comments')).toBeNull();
  });

  it('keyboard: the page is a KeyboardForm (iOS inset, drag or tap outside closes the keyboard)', async () => {
    setStore(store('S1'));
    await render(<MaterialDetailScreen />);
    const form = screen.getByTestId('keyboard-form');
    expect(form.props.automaticallyAdjustKeyboardInsets).toBe(true);
    expect(form.props.keyboardShouldPersistTaps).toBe('handled');
    expect(['interactive', 'on-drag']).toContain(form.props.keyboardDismissMode);
  });
});

describe('AC 2 / 3: adding a comment', () => {
  it.each(['S1', 'M', 'T'] as const)('%s writes with the toolbar and sends; the editor clears', async (who) => {
    const s = store(who, []);
    setStore(s);
    await render(<MaterialDetailScreen />);
    expect(screen.getByLabelText('Formatting')).toBeTruthy();
    expect(button('Bold')).toBeTruthy();
    expect(editor()).toHaveAccessibleName('Comment');
    // ARU-250 AC 1 / AC 6: bold comes from the toolbar (typed `**` stays literal); the field shows no marks.
    await fireEvent.changeText(editor(), 'Nice post');
    await fireEvent(editor(), 'selectionChange', { nativeEvent: { selection: { start: 5, end: 9 } } });
    await fireEvent.press(button('Bold'));
    expect(fieldText(editor())).toBe('Nice post');
    await fireEvent.press(button('Send'));
    await waitFor(() => expect(s.addMaterialComment).toHaveBeenCalledWith('A', 'Nice **post**'));
    await waitFor(() => expect(fieldText(editor())).toBe(''));
    expect(button('Send')).toBeDisabled();
  });

  it.each(['', '    ', '\n\n', ' \n\t '])('AC 3: Send is disabled for %j', async (text) => {
    const s = store('S1', []);
    setStore(s);
    await render(<MaterialDetailScreen />);
    await fireEvent.changeText(editor(), text);
    expect(button('Send')).toBeDisabled();
    await fireEvent.press(button('Send'));
    expect(s.addMaterialComment).not.toHaveBeenCalled();
  });

  it('AC 3: typing past 10,000 characters is blocked, with a message', async () => {
    setStore(store('S1', []));
    await render(<MaterialDetailScreen />);
    await fireEvent.changeText(editor(), 'a'.repeat(10_050));
    expect(editor().props.value).toHaveLength(10_000);
    expect(screen.getByText('A comment can be at most 10,000 characters.')).toBeTruthy();
    expect(button('Send')).toBeEnabled();
  });

  it('a double tap on Send adds one comment; the button reads "Sending…" meanwhile', async () => {
    let finish: () => void = () => {};
    const s = store('S1', [], { addMaterialComment: jest.fn(() => new Promise<void>((r) => (finish = r))) });
    setStore(s);
    await render(<MaterialDetailScreen />);
    await fireEvent.changeText(editor(), 'Once');
    fireEvent.press(button('Send'));
    await waitFor(() => expect(button('Sending…')).toBeDisabled());
    await fireEvent.press(button('Sending…'));
    expect(s.addMaterialComment).toHaveBeenCalledTimes(1);
    finish();
    await waitFor(() => expect(editor().props.value).toBe(''));
  });

  it.each([
    ['offline', 'Network request failed'],
    ['AC 9: a listed word', "This text contains words that aren't allowed. Please change it."],
  ])('%s: the error shows under the editor and the text stays', async (_case, message) => {
    const s = store('S1', [], { addMaterialComment: jest.fn().mockRejectedValue(new Error(message)) });
    setStore(s);
    await render(<MaterialDetailScreen />);
    await fireEvent.changeText(editor(), 'My text');
    await fireEvent.press(button('Send'));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(editor().props.value).toBe('My text');
    expect(button('Send')).toBeEnabled();
  });
});

describe('AC 4-7, 12: the ⋯ menu', () => {
  it('a student: Edit and Delete on their own; Report and Block on others\'; nothing on a deleted account\'s', async () => {
    setStore(store('S1'));
    await render(<MaterialDetailScreen />);
    expect(await menuOf('c1')).toEqual(['Edit', 'Delete']);
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    expect(await menuOf('c2')).toEqual(['Report', 'Block Student Sue']);
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    expect(await menuOf('cT')).toEqual(['Report', 'Block Teacher Tess']);
    expect(screen.queryByTestId('comment-menu-cGone')).toBeNull();
  });

  it('a mentor on someone else\'s post: only Report and Block on others\' comments', async () => {
    setStore(store('N'));
    await render(<MaterialDetailScreen />);
    expect(await menuOf('c1')).toEqual(['Report', 'Block Student Sam']);
    expect(screen.queryByTestId('comment-menu-cGone')).toBeNull();
  });

  it('AC 6: the post\'s author: Delete, Report and Block on every comment (the teacher\'s too), never Edit', async () => {
    setStore(store('M'));
    await render(<MaterialDetailScreen />);
    expect(await menuOf('c1')).toEqual(['Delete', 'Report', 'Block Student Sam']);
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    expect(await menuOf('cT')).toEqual(['Delete', 'Report', 'Block Teacher Tess']);
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    // AC 12: a deleted account's comment has Delete only.
    expect(await menuOf('cGone')).toEqual(['Delete']);
  });

  it('AC 6: the teacher on any post: Delete, Report and Block on others\'; Edit and Delete on their own', async () => {
    setStore(store('T'));
    await render(<MaterialDetailScreen />);
    expect(await menuOf('c2')).toEqual(['Delete', 'Report', 'Block Student Sue']);
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    expect(await menuOf('cT')).toEqual(['Edit', 'Delete']);
    await fireEvent.press(screen.getByTestId('action-menu-backdrop'));
    expect(await menuOf('cGone')).toEqual(['Delete']);
  });

  it('AC 6: a post\'s author who was made a student only reports and blocks', async () => {
    const exMentor = { ...users.M, role: 'student' as const };
    setStore(fakeStore('M', { currentUser: exMentor, materials: [A, B], materialComments: all }));
    await render(<MaterialDetailScreen />);
    expect(await menuOf('c1')).toEqual(['Report', 'Block Student Sam']);
    expect(screen.queryByTestId('comment-menu-cGone')).toBeNull();
  });

  it('Delete is drawn in the danger colour, Edit in the theme colour', async () => {
    setStore(store('S1'));
    await render(<MaterialDetailScreen />);
    await menuOf('c1');
    const menu = within(screen.getByTestId('action-menu'));
    expect(menu.getByText('Delete')).toHaveStyle({ color: colors.danger });
    expect(menu.getByText('Edit')).toHaveStyle({ color: colors.primary });
  });
});

describe('AC 4: editing my comment', () => {
  it('Edit loads the comment into the editor with Save and Cancel; Save sends the new text and clears', async () => {
    const s = store('S1');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await menuOf('c1');
    await pressAction('Edit');
    expect(editor().props.value).toBe('Comment c1');
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();
    await fireEvent.changeText(editor(), 'Changed');
    await fireEvent.press(button('Save'));
    await waitFor(() => expect(s.updateMaterialComment).toHaveBeenCalledWith('c1', 'Changed'));
    expect(s.addMaterialComment).not.toHaveBeenCalled();
    await waitFor(() => expect(button('Send')).toBeDisabled());
    expect(editor().props.value).toBe('');
  });

  it('Cancel keeps the old text and goes back to a new comment', async () => {
    const s = store('S1');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await menuOf('c1');
    await pressAction('Edit');
    await fireEvent.changeText(editor(), 'Never saved');
    await fireEvent.press(button('Cancel'));
    expect(s.updateMaterialComment).not.toHaveBeenCalled();
    expect(editor().props.value).toBe('');
    expect(button('Send')).toBeTruthy();
    expect(within(screen.getByTestId('comment-c1')).getByText('Comment c1')).toBeTruthy();
  });

  it('Save is disabled for a blank text', async () => {
    setStore(store('S1'));
    await render(<MaterialDetailScreen />);
    await menuOf('c1');
    await pressAction('Edit');
    await fireEvent.changeText(editor(), '  \n ');
    expect(button('Save')).toBeDisabled();
  });

  it('a refused edit (a listed word) shows the error and keeps the text in the editor', async () => {
    const message = "This text contains words that aren't allowed. Please change it.";
    setStore(store('S1', all, { updateMaterialComment: jest.fn().mockRejectedValue(new Error(message)) }));
    await render(<MaterialDetailScreen />);
    await menuOf('c1');
    await pressAction('Edit');
    await fireEvent.changeText(editor(), 'Bad text');
    await fireEvent.press(button('Save'));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(editor().props.value).toBe('Bad text');
    expect(button('Save')).toBeEnabled();
  });

  it('deleted while being edited: "This comment no longer exists." and the list no longer shows it', async () => {
    const s = store('S1', all, {
      updateMaterialComment: jest.fn(async () => {
        // The store reloads the list, then reports the error.
        setStore(store('S1', [c2, cT, cGone]));
        throw new Error('This comment no longer exists.');
      }),
    });
    setStore(s);
    const view = await render(<MaterialDetailScreen />);
    await menuOf('c1');
    await pressAction('Edit');
    await fireEvent.changeText(editor(), 'Too late');
    await fireEvent.press(button('Save'));
    expect(await screen.findByText('This comment no longer exists.')).toBeTruthy();
    await view.rerender(<MaterialDetailScreen />);
    expect(screen.queryByTestId('comment-c1')).toBeNull();
    // The typed text is kept; it can be sent as a new comment.
    expect(editor().props.value).toBe('Too late');
    expect(button('Send')).toBeEnabled();
  });
});

describe('AC 5 / 6: deleting', () => {
  it('own comment: asks first; confirming deletes it', async () => {
    const alert = confirmWith(1);
    const s = store('S1');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await menuOf('c1');
    await pressAction('Delete');
    expect(alert.mock.calls[0][0]).toBe('Delete comment');
    expect(alert.mock.calls[0][1]).toBe('Delete your comment?');
    await waitFor(() => expect(s.deleteMaterialComment).toHaveBeenCalledWith('c1'));
  });

  it('Cancel keeps it', async () => {
    confirmWith(0);
    const s = store('S1');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await menuOf('c1');
    await pressAction('Delete');
    expect(s.deleteMaterialComment).not.toHaveBeenCalled();
    expect(screen.getByTestId('comment-c1')).toBeTruthy();
  });

  it('the post\'s author deletes the teacher\'s comment, with the same question naming the author', async () => {
    const alert = confirmWith(1);
    const s = store('M');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await menuOf('cT');
    await pressAction('Delete');
    expect(alert.mock.calls[0][1]).toBe("Delete Teacher Tess's comment?");
    await waitFor(() => expect(s.deleteMaterialComment).toHaveBeenCalledWith('cT'));
  });

  it('the teacher deletes a deleted account\'s comment', async () => {
    const alert = confirmWith(1);
    const s = store('T');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await menuOf('cGone');
    await pressAction('Delete');
    expect(alert.mock.calls[0][1]).toBe("Delete Deleted account's comment?");
    await waitFor(() => expect(s.deleteMaterialComment).toHaveBeenCalledWith('cGone'));
  });

  it('a refused delete shows the error on that comment', async () => {
    confirmWith(1);
    const message = "Only the comment's author, the post's author or the teacher can delete this comment.";
    setStore(store('T', all, { deleteMaterialComment: jest.fn().mockRejectedValue(new Error(message)) }));
    await render(<MaterialDetailScreen />);
    await menuOf('c2');
    await pressAction('Delete');
    expect(await within(screen.getByTestId('comment-c2')).findByText(message)).toBeTruthy();
  });

  it('deleting the comment I am editing leaves the editor empty', async () => {
    confirmWith(1);
    const s = store('S1');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await menuOf('c1');
    await pressAction('Edit');
    expect(editor().props.value).toBe('Comment c1');
    await menuOf('c1');
    await pressAction('Delete');
    await waitFor(() => expect(s.deleteMaterialComment).toHaveBeenCalledWith('c1'));
    await waitFor(() => expect(editor().props.value).toBe(''));
    expect(button('Send')).toBeTruthy();
  });
});

describe('AC 10 / 11: Report and Block', () => {
  it('Report opens the Report page for a Blog comment', async () => {
    const { router } = require('expo-router');
    setStore(store('S1'));
    await render(<MaterialDetailScreen />);
    await menuOf('c2');
    await pressAction('Report');
    expect(router.push).toHaveBeenCalledWith({ pathname: '/report', params: { kind: 'blog_comment', id: 'c2' } });
  });

  it('Block asks, then blocks the comment\'s author (without leaving the post)', async () => {
    const { router } = require('expo-router');
    confirmWith(1);
    const s = store('S1');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await menuOf('c2');
    await pressAction('Block Student Sue');
    await waitFor(() => expect(s.blockUser).toHaveBeenCalledWith('S2'));
    expect(router.back).not.toHaveBeenCalled();
  });

  it('the teacher\'s Reports list shows a Blog comment report: its kind, Blog as the place, the post and the text', async () => {
    const report: ContentReport = {
      id: 'r1',
      reporterId: 'S1',
      kind: 'blog_comment',
      contentId: 'c2',
      authorId: 'S2',
      title: 'Post A',
      text: 'Comment c2',
      reason: 'offensive',
      status: 'open',
      createdAt: '2026-10-26T10:00:00.000Z',
      resolvedById: null,
    };
    const s = fakeStore('T', { contentReports: [report] });
    setStore(s);
    const view = await render(<ReportsScreen />);
    const card = within(screen.getByTestId('report-r1'));
    expect(card.getByText('Blog comment')).toBeTruthy();
    expect(card.getByText('Blog')).toBeTruthy();
    expect(card.getByText('Post A')).toBeTruthy();
    expect(card.getByText('Comment c2')).toBeTruthy();
    await fireEvent.press(card.getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(s.dismissReport).toHaveBeenCalledWith('r1'));
    confirmWith(1);
    await fireEvent.press(card.getByRole('button', { name: 'Delete content' }));
    await waitFor(() => expect(s.deleteReportedContent).toHaveBeenCalledWith(report));
    await view.rerender(ru(<ReportsScreen />));
    expect(within(screen.getByTestId('report-r1')).getByText('Комментарий в блоге')).toBeTruthy();
  });
});

describe('AC 8: the comment count on the Blog card', () => {
  it('an icon left of the heart with the number of comments; hidden at 0', async () => {
    setStore(store('S1', [c1, c2, cT, comment('b1', 'S2', 1, { materialId: 'B' })]));
    await render(<MaterialsScreen />);
    const a = screen.getByTestId('comments-A');
    expect(a).toHaveAccessibleName('3 comments');
    expect(within(a).getByText('3')).toHaveStyle({ color: colors.muted });
    expect(within(a).getByTestId('icon-chatbubble-outline').props.color).toBe(colors.muted);
    expect(screen.getByTestId('comments-B')).toHaveAccessibleName('1 comment');
    // Next to the heart: the comment icon comes just before it on the card.
    const order = screen.getAllByTestId(/^(comments|like)-A$/).map((n) => n.props.testID);
    expect(order).toEqual(['comments-A', 'like-A']);
  });

  it('0 comments: the icon without a number; 12 comments: "12"', async () => {
    const twelve = Array.from({ length: 12 }, (_, i) => comment(`n${i}`, 'S2', i, { materialId: 'B' }));
    setStore(store('S1', twelve));
    await render(<MaterialsScreen />);
    const a = screen.getByTestId('comments-A');
    expect(a).toHaveAccessibleName('Comments');
    expect(within(a).queryByText(/\d/)).toBeNull();
    expect(within(a).getByTestId('icon-chatbubble-outline')).toBeTruthy();
    expect(within(screen.getByTestId('comments-B')).getByText('12')).toBeTruthy();
  });

  it('tapping the icon opens the post; the heart next to it still likes without opening', async () => {
    const { router } = require('expo-router');
    const s = store('S1', [c1]);
    setStore(s);
    await render(<MaterialsScreen />);
    await fireEvent.press(screen.getByTestId('comments-A'));
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/materials/[id]', params: { id: 'A' } });
    await fireEvent.press(screen.getByTestId('like-A'));
    expect(s.likeMaterial).toHaveBeenCalledWith('A');
    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('the card shows only the count, never the comments\' text; a touch area of at least 44×44', async () => {
    setStore(store('S1', [comment('long', 'S2', 1, { body: 'A very long comment '.repeat(50) })]));
    await render(<MaterialsScreen />);
    expect(screen.queryByText(/A very long comment/)).toBeNull();
    expect(screen.getByTestId('comments-A').props.hitSlop).toBe(12);
  });

  it('Russian: the count is read in Russian', async () => {
    setStore(store('S1', [c1, c2]));
    await render(ru(<MaterialsScreen />));
    expect(screen.getByTestId('comments-A')).toHaveAccessibleName('2 комментария');
    expect(screen.getByTestId('comments-B')).toHaveAccessibleName('Комментарии');
  });

  it('the Knowledge base tab has no comment icons', async () => {
    setStore(store('S1', [c1]));
    await render(<MaterialsScreen />);
    await fireEvent.press(screen.getByRole('tab', { name: 'Knowledge base' }));
    expect(screen.queryByTestId('comments-A')).toBeNull();
  });
});
