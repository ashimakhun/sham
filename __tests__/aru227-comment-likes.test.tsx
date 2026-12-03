// ARU-227: likes on Blog comments, and the Comments and likes switch. Each comment has a heart with its count (hidden
// at 0) next to its author; the heart likes or unlikes someone else's comment; on my own it is not a button; the
// count opens Liked by (newest first). One new switch right after New materials for every role; a tap on either push
// opens the post.
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';

import MaterialDetailScreen from '@/app/materials/[id]';
import { commentLikesOf } from '@/components/CommentLikes';
import { dbErrorMessage, translate } from '@/i18n';
import { I18nContext, make } from '@/i18n/context';
import en from '@/i18n/en.json';
import notes from '@/i18n/notes.json';
import ru from '@/i18n/ru.json';
import { notificationSwitchesFor } from '@/lib/notificationSwitches';
import { parseTap, TAP_TARGETS, tapTarget, type TapContext } from '@/lib/notificationTap';
import { colors } from '@/lib/theme';
import type { Material, MaterialComment, MaterialCommentLike } from '@/lib/types';

import { fakeStore, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

// Post P is by mentor M; comments by student S1, mentor N, the teacher and a deleted account.
const P: Material = { id: 'P', teacherId: 'M', title: 'Post P', body: 'x', createdAt: '2026-11-20T10:00:00.000Z' };
const comment = (id: string, authorId: string | null, minute: number): MaterialComment => {
  const at = `2026-11-25T10:0${minute}:00.000Z`;
  return { id, materialId: 'P', authorId, body: `Comment ${id}`, createdAt: at, updatedAt: at };
};
const cS = comment('cS', 'S1', 1);
const cN = comment('cN', 'N', 2);
const cT = comment('cT', 'T', 3);
const cGone = comment('cGone', null, 4);
const all = [cS, cN, cT, cGone];
const like = (commentId: string, userId: string, minute: number): MaterialCommentLike => ({
  commentId,
  userId,
  createdAt: `2026-11-26T09:0${minute}:00.000Z`,
});

type Over = Parameters<typeof fakeStore>[1];
const store = (who: keyof typeof users, materialCommentLikes: MaterialCommentLike[] = [], over: Over = {}) =>
  fakeStore(who, { materials: [P], materialComments: all, materialCommentLikes, ...over });
const inRussian = (ui: React.ReactElement) => <I18nContext.Provider value={make('ru')}>{ui}</I18nContext.Provider>;
// My own comment's heart is decoration, hidden from screen readers: found only with hidden elements included.
const hidden = { includeHiddenElements: true };
const heart = (id: string) => screen.getByTestId(`comment-like-${id}`, hidden);
// jest.setup.js mocks Ionicons as a Text with testID icon-<name>.
const icon = (node: ReturnType<typeof screen.getByTestId>, name: string) => within(node).getByTestId(`icon-${name}`, hidden).props;
const count = (id: string) => screen.queryByTestId(`comment-likes-${id}`);

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'P';
});

describe('commentLikesOf', () => {
  const getUser = (id: string) => users[id];
  it('one comment, newest first, with whether I liked it', () => {
    const likes = [like('cS', 'N', 1), like('cS', 'T', 3), like('cN', 'S1', 2), like('cS', 'S2', 2)];
    const mine = commentLikesOf('cS', likes, getUser, 'T');
    expect(mine.likers.map((u) => u.id)).toEqual(['T', 'S2', 'N']);
    expect(mine.count).toBe(3);
    expect(mine.liked).toBe(true);
    expect(commentLikesOf('cS', likes, getUser, 'S1').liked).toBe(false);
    expect(commentLikesOf('cT', likes, getUser, 'S1')).toEqual({ likers: [], count: 0, liked: false });
  });

  it('a liker whose profile does not load is not counted (the post\'s rule)', () => {
    const likes = [like('cS', 'N', 1), like('cS', 'ghost', 2)];
    expect(commentLikesOf('cS', likes, getUser, 'ghost')).toMatchObject({ count: 1, liked: false });
  });
});

describe('AC 1: a heart on each comment', () => {
  it.each(['S1', 'M', 'T'] as const)('%s: every comment has a heart; the number is hidden at 0 and shown from 1', async (who) => {
    setStore(store(who, [like('cN', 'S2', 1), like('cGone', 'S2', 2), like('cGone', 'S3', 3)]));
    await render(<MaterialDetailScreen />);
    for (const c of all) expect(within(screen.getByTestId(`comment-${c.id}`)).getByTestId(`comment-like-${c.id}`, hidden)).toBeTruthy();
    expect(count('cS')).toBeNull();
    expect(count('cT')).toBeNull();
    expect(within(count('cN')!).getByText('1')).toBeTruthy();
    expect(within(count('cGone')!).getByText('2')).toBeTruthy();
  });

  it('the heart is an outline in the muted colour, and filled in the theme colour once I liked it', async () => {
    setStore(store('S2', [like('cN', 'S2', 1)]));
    await render(<MaterialDetailScreen />);
    expect(icon(heart('cN'), 'heart').color).toBe(colors.primary);
    expect(icon(heart('cT'), 'heart-outline').color).toBe(colors.muted);
    expect(heart('cN').props.accessibilityState).toMatchObject({ selected: true });
    expect(heart('cT').props.accessibilityState).toMatchObject({ selected: false });
  });

  it('the heart sits in the comment\'s author row, before the ⋯ menu', async () => {
    setStore(store('S2'));
    await render(<MaterialDetailScreen />);
    const ids = within(screen.getByTestId('comment-cN'))
      .getAllByTestId(/^comment-(like|menu)-cN$/)
      .map((n) => n.props.testID);
    expect(ids).toEqual(['comment-like-cN', 'comment-menu-cN']);
  });
});

describe('AC 2: like and unlike', () => {
  it.each(['S2', 'M', 'T'] as const)('%s likes someone else\'s comment with one tap', async (who) => {
    const s = store(who);
    setStore(s);
    await render(<MaterialDetailScreen />);
    expect(heart('cS').props.accessibilityRole).toBe('button');
    expect(heart('cS').props.accessibilityLabel).toBe('Like');
    await fireEvent.press(heart('cS'));
    expect(s.likeComment).toHaveBeenCalledTimes(1);
    expect(s.likeComment).toHaveBeenCalledWith('cS');
    expect(s.unlikeComment).not.toHaveBeenCalled();
    // The post's own like is not touched.
    expect(s.likeMaterial).not.toHaveBeenCalled();
  });

  it('a tap on a liked comment removes the like', async () => {
    const s = store('S2', [like('cS', 'S2', 1), like('cS', 'N', 2)]);
    setStore(s);
    await render(<MaterialDetailScreen />);
    expect(heart('cS').props.accessibilityLabel).toBe('Unlike, 2 likes');
    await fireEvent.press(heart('cS'));
    expect(s.unlikeComment).toHaveBeenCalledWith('cS');
    expect(s.likeComment).not.toHaveBeenCalled();
  });

  it('a comment by a deleted account can be liked', async () => {
    const s = store('S2');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await fireEvent.press(heart('cGone'));
    expect(s.likeComment).toHaveBeenCalledWith('cGone');
  });

  it('a fast double tap saves one like', async () => {
    let finish: () => void = () => {};
    const s = store('S2', [], { likeComment: jest.fn(() => new Promise<void>((resolve) => (finish = resolve))) });
    setStore(s);
    await render(<MaterialDetailScreen />);
    await fireEvent.press(heart('cS'));
    await fireEvent.press(heart('cS'));
    expect(s.likeComment).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    // Saved: the heart takes taps again.
    await fireEvent.press(heart('cS'));
    expect(s.likeComment).toHaveBeenCalledTimes(2);
  });

  it('a failed like (offline) leaves the heart as it was and shows the error on that comment', async () => {
    const s = store('S2', [], { likeComment: jest.fn(async () => Promise.reject(new Error('Network request failed'))) });
    setStore(s);
    await render(<MaterialDetailScreen />);
    await fireEvent.press(heart('cS'));
    expect(within(screen.getByTestId('comment-cS')).getByText('Network request failed')).toBeTruthy();
    expect(icon(heart('cS'), 'heart-outline').color).toBe(colors.muted);
    expect(count('cS')).toBeNull();
    expect(within(screen.getByTestId('comment-cN')).queryByText('Network request failed')).toBeNull();
    // The ⋯ menu is still there.
    expect(screen.getByTestId('comment-menu-cS')).toBeTruthy();
  });
});

describe('AC 3: not my own comment', () => {
  it.each([
    ['S1', 'cS'],
    ['N', 'cN'],
    ['T', 'cT'],
  ] as const)('%s: the heart on their own comment is shown with the count but is not a button', async (who, id) => {
    const s = store(who, [like(id, 'S2', 1)]);
    setStore(s);
    await render(<MaterialDetailScreen />);
    const own = heart(id);
    expect(own.props.accessibilityRole).toBeUndefined();
    expect(own.props.onPress).toBeUndefined();
    expect(own.props.onClick).toBeUndefined();
    // Screen readers skip it: without hidden elements it isn't found.
    expect(screen.queryByTestId(`comment-like-${id}`)).toBeNull();
    expect(within(count(id)!).getByText('1')).toBeTruthy();
    // No button in the card likes it.
    const labels = within(screen.getByTestId(`comment-${id}`))
      .getAllByRole('button')
      .map((b) => b.props.accessibilityLabel as string);
    expect(labels.some((l) => /^(Like|Unlike)($|,)/.test(l))).toBe(false);
    await fireEvent.press(own).catch(() => {});
    expect(s.likeComment).not.toHaveBeenCalled();
    expect(s.unlikeComment).not.toHaveBeenCalled();
  });

  it('the database\'s refusal has a text in both languages', () => {
    const error = { message: "You can't like your own comment.", code: '42501', hint: 'sham:comment_like_own' };
    expect(dbErrorMessage(error, 'en')).toBe("You can't like your own comment.");
    expect(dbErrorMessage(error, 'ru')).toBe('Нельзя поставить лайк своему комментарию.');
    expect(en['db.comment_like_own']).toBe("You can't like your own comment.");
  });
});

describe('AC 4: who liked', () => {
  const likes = [like('cS', 'N', 1), like('cS', 'T', 3), like('cS', 'S2', 2)];

  it.each(['S2', 'M', 'T'] as const)('%s: a tap on the count opens Liked by, newest first, with filled hearts', async (who) => {
    const s = store(who, likes);
    setStore(s);
    await render(<MaterialDetailScreen />);
    expect(screen.queryByTestId('comment-liked-by')).toBeNull();
    expect(count('cS')!.props.accessibilityRole).toBe('button');
    expect(count('cS')!.props.accessibilityLabel).toBe('Liked by, 3 likes');
    await fireEvent.press(count('cS')!);
    const sheet = within(screen.getByTestId('comment-liked-by'));
    expect(sheet.getByRole('header', { name: 'Liked by' })).toBeTruthy();
    const names = sheet.getAllByText(/Teacher Tess|Student Sue|Mentor Nina/).map((n) => n.props.children as string);
    expect(names).toEqual(['Teacher Tess', 'Student Sue', 'Mentor Nina']);
    const hearts = sheet.getAllByTestId('icon-heart', hidden);
    expect(hearts).toHaveLength(3);
    for (const h of hearts) expect(h.props.color).toBe(colors.primary);
    // Opening the list likes nothing.
    expect(s.likeComment).not.toHaveBeenCalled();
    expect(s.unlikeComment).not.toHaveBeenCalled();
  });

  it('Close and a tap outside close it', async () => {
    setStore(store('S2', likes));
    await render(<MaterialDetailScreen />);
    await fireEvent.press(count('cS')!);
    await fireEvent.press(screen.getByTestId('liked-by-close'));
    expect(screen.queryByTestId('comment-liked-by')).toBeNull();
    await fireEvent.press(count('cS')!);
    await fireEvent.press(screen.getByTestId('liked-by-backdrop'));
    expect(screen.queryByTestId('comment-liked-by')).toBeNull();
  });

  it('works on my own comment too', async () => {
    setStore(store('S1', likes));
    await render(<MaterialDetailScreen />);
    await fireEvent.press(count('cS')!);
    expect(within(screen.getByTestId('comment-liked-by')).getByText('Mentor Nina')).toBeTruthy();
  });

  it('in Russian', async () => {
    setStore(store('S2', likes));
    await render(inRussian(<MaterialDetailScreen />));
    expect(heart('cS').props.accessibilityLabel).toBe('Убрать лайк, 3 лайка');
    expect(count('cS')!.props.accessibilityLabel).toBe('Понравилось, 3 лайка');
    await fireEvent.press(count('cS')!);
    const sheet = within(screen.getByTestId('comment-liked-by'));
    expect(sheet.getByRole('header', { name: 'Понравилось' })).toBeTruthy();
    expect(sheet.getByRole('button', { name: 'Закрыть' })).toBeTruthy();
  });
});

describe('AC 5: one switch, Comments and likes', () => {
  it.each(['student', 'mentor', 'teacher'] as const)('%s: right after New materials, once, in both languages', (role) => {
    const list = notificationSwitchesFor(role, 'en');
    const kinds = list.map((s) => s.kind);
    expect(kinds.indexOf('comments')).toBe(kinds.indexOf('new_material') + 1);
    expect(kinds.filter((k) => k === 'comments')).toHaveLength(1);
    expect(kinds[kinds.indexOf('comments') + 1]).toBe('meeting_notes');
    expect(list.find((s) => s.kind === 'comments')?.label).toBe('Comments and likes');
    expect(notificationSwitchesFor(role, 'ru').find((s) => s.kind === 'comments')?.label).toBe('Комментарии и лайки');
  });

  it('the other switches keep their order', () => {
    expect(notificationSwitchesFor('teacher', 'en').map((s) => s.kind)).toEqual([
      'daily_homework',
      'homework_submitted',
      'chat_message',
      'general_chat',
      'new_material',
      'comments',
      'meeting_notes',
      'new_account',
    ]);
    expect(notificationSwitchesFor('student', 'en').map((s) => s.kind)).toEqual([
      'meeting_started',
      'new_homework',
      'homework_due',
      'daily_homework',
      'homework_reviewed',
      'photo_deletion',
      'chat_message',
      'general_chat',
      'new_material',
      'comments',
      'meeting_notes',
    ]);
  });
});

describe('AC 9: a tap on either push opens the post', () => {
  const POST = '3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
  const ctx: TapContext = { userId: 'U1', courses: [], meetings: [], assignments: [], homework: [], materials: [{ id: POST }], materialFiles: [] };

  it('kind comments with material_id → the Blog post page, on the Materials tab', () => {
    const tap = parseTap({ kind: 'comments', to: 'U1', material_id: POST });
    expect(tap).toEqual({ kind: 'comments', to: 'U1', ids: { material_id: POST } });
    expect(tapTarget(tap!, ctx)).toEqual({ href: `/materials/${POST}`, tab: '/materials', resetsToTab: false, loaded: true });
  });

  it('a post that is not loaded (deleted meanwhile) still opens its page, after one reload: it shows "not found"', () => {
    const tap = parseTap({ kind: 'comments', to: 'U1', material_id: POST })!;
    expect(tapTarget(tap, { ...ctx, materials: [] })).toMatchObject({ href: `/materials/${POST}`, loaded: false });
  });

  it('another account\'s push, or a missing or broken id, opens nothing', () => {
    expect(tapTarget(parseTap({ kind: 'comments', to: 'U2', material_id: POST })!, ctx)).toBeNull();
    expect(tapTarget(parseTap({ kind: 'comments', to: 'U1' })!, ctx)).toBeNull();
    expect(tapTarget(parseTap({ kind: 'comments', to: 'U1', material_id: '../roles' })!, ctx)).toBeNull();
    expect(Object.keys(TAP_TARGETS)).toContain('comments');
  });
});

describe('AC 11: every new text is in both catalogs, with a note', () => {
  it.each([
    'notifications.switch.comments',
    'comments.likedBy',
    'comments.likedByOpen_one',
    'comments.likedByOpen_few',
    'comments.likedByOpen_many',
    'comments.likedByOpen_other',
    'comments.likedByClose',
    'db.comment_like_own',
  ] as const)('%s', (id) => {
    expect(en[id]).toBeTruthy();
    expect(ru[id]).toBeTruthy();
    expect(ru[id]).not.toBe(en[id]);
    expect(notes[id]).toBeTruthy();
  });

  it('the count\'s label follows Russian plurals', () => {
    expect(translate('ru', 'comments.likedByOpen', { count: 1 })).toBe('Понравилось, 1 лайк');
    expect(translate('ru', 'comments.likedByOpen', { count: 5 })).toBe('Понравилось, 5 лайков');
    expect(translate('en', 'comments.likedByOpen', { count: 1 })).toBe('Liked by, 1 like');
  });
});
