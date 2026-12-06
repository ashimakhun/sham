// ARU-249 (QA): the like heart and its count in the last row, aligned right, of the Blog card, the post page and every
// comment; the count about 4 pt after the heart with a one-digit slot kept at 0; only the count, no likers' names; the
// heart's touch area at least 44 × 44 pt on iOS and Android; errors under the like row.
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import MaterialsScreen from '@/app/(tabs)/materials';
import MaterialDetailScreen from '@/app/materials/[id]';
import { COUNT_SLOT } from '@/components/LikeHeart';
import { make, I18nContext } from '@/i18n/context';
import type { Material, MaterialComment, MaterialCommentLike, MaterialLike } from '@/lib/types';

import { fakeStore, users } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const A: Material = {
  id: 'A',
  teacherId: 'T',
  title: 'Post A',
  body: 'Body of A',
  link: 'https://x.y',
  createdAt: '2026-10-20T10:00:00.000Z',
};
const B: Material = { id: 'B', teacherId: 'M', title: 'Post B', body: 'Body of B', createdAt: '2026-10-21T10:00:00.000Z' };
const comment = (id: string, authorId: string, minute: number): MaterialComment => {
  const at = `2026-11-25T10:0${minute}:00.000Z`;
  return { id, materialId: 'A', authorId, body: `Comment ${id}`, createdAt: at, updatedAt: at };
};
const c1 = comment('c1', 'S2', 1);
const c2 = comment('c2', 'N', 2);
const c3 = comment('c3', 'S1', 3);
const postLike = (materialId: string, userId: string, minute = 0): MaterialLike => ({
  materialId,
  userId,
  createdAt: `2026-10-25T10:0${minute}:00.000Z`,
});
const commentLike = (commentId: string, userId: string, minute = 0): MaterialCommentLike => ({
  commentId,
  userId,
  createdAt: `2026-11-26T09:0${minute}:00.000Z`,
});
type Over = Parameters<typeof fakeStore>[1];
const store = (who: keyof typeof users, over: Over = {}) =>
  fakeStore(who, { materials: [A, B], materialComments: [c1, c2, c3], ...over });
const hidden = { includeHiddenElements: true };
const flat = (node: { props: { style?: unknown } }) => StyleSheet.flatten(node.props.style as never) ?? {};

/** Text and testIDs of a subtree in reading (render) order. */
type Json = { type: string; props: Record<string, unknown>; children: (Json | string)[] | null };
function sequence(node: Json | Json[] | string | null, out: string[] = []): string[] {
  if (node == null) return out;
  if (Array.isArray(node)) {
    node.forEach((n) => sequence(n, out));
    return out;
  }
  if (typeof node === 'string') {
    out.push(node);
    return out;
  }
  if (typeof node.props.testID === 'string') out.push(`#${node.props.testID}`);
  (node.children ?? []).forEach((n) => sequence(n, out));
  return out;
}
const at = (seq: string[], pred: (s: string) => boolean) => {
  const i = seq.findIndex(pred);
  if (i < 0) throw new Error(`not found in ${JSON.stringify(seq)}`);
  return i;
};
const pressableStyle = (node: { props: { style?: unknown } }) =>
  StyleSheet.flatten(
    (typeof node.props.style === 'function'
      ? (node.props.style as (s: { pressed: boolean }) => unknown)({ pressed: false })
      : node.props.style) as never,
  ) ?? {};

/**
 * The heart's touch width on Android: Android does not hit-test touches outside the parent's bounds, so hitSlop
 * counts only where the like row has room for it. The heart button is the last thing in a right-aligned row, so the
 * right hitSlop counts only as far as the row's own right padding reaches.
 */
function androidWidth(contentWidth: number, hitSlop: unknown, rowPaddingRight: number) {
  const slop = typeof hitSlop === 'number' ? { left: hitSlop, right: hitSlop } : ((hitSlop ?? {}) as { left?: number; right?: number });
  return contentWidth + (slop.left ?? 0) + Math.min(slop.right ?? 0, rowPaddingRight);
}

beforeEach(() => {
  jest.clearAllMocks();
  params.id = 'A';
});

describe('AC 1: Blog card', () => {
  it.each(['S1', 'M', 'T'] as const)('%s: title → author line (with link) → text → comment icon → heart, all in that order', async (who) => {
    setStore(store(who, { materialLikes: [postLike('A', 'S2')] }));
    await render(<MaterialsScreen />);
    const seq = sequence(screen.toJSON() as never);
    const title = at(seq, (s) => s === 'Post A');
    const author = at(seq, (s) => /^ · .* · 🔗 link$/.test(s));
    const body = at(seq, (s) => s === 'Body of A');
    const comments = at(seq, (s) => s === '#comments-A');
    const heart = at(seq, (s) => s === '#like-A');
    expect([title, author, body, comments, heart]).toEqual([...[title, author, body, comments, heart]].sort((a, b) => a - b));
    // B has no link: its author line has no link marker.
    expect(screen.getAllByText(/🔗 link/)).toHaveLength(1);
  });

  it('the heart is not on the author line; the like row is aligned right and holds the comment icon then the heart', async () => {
    setStore(store('S1'));
    await render(<MaterialsScreen />);
    const row = screen.getByTestId('like-row-A');
    expect(flat(row).justifyContent).toBe('flex-end');
    const seq = sequence(row as never);
    expect(seq.indexOf('#comments-A')).toBeLessThan(seq.indexOf('#like-A'));
    expect(within(row).queryByText(/Teacher Tess/)).toBeNull();
  });

  it('about 16 pt between the comment icon and the heart', async () => {
    setStore(store('S1'));
    await render(<MaterialsScreen />);
    const gap = (flat(screen.getByTestId('like-row-A')).gap as number) ?? 0;
    const margin = (pressableStyle(screen.getByTestId('comments-A')).marginRight as number) ?? 0;
    expect(gap + margin).toBeGreaterThanOrEqual(12);
    expect(gap + margin).toBeLessThanOrEqual(20);
  });
});

describe('AC 2 / AC 8: post page', () => {
  it.each(['S1', 'M', 'T'] as const)('%s: title → author line (no heart) → text → heart; no likers anywhere', async (who) => {
    // Likers S3 and M2 wrote no comment, so their names may not show anywhere on the page.
    setStore(store(who, { materialLikes: [postLike('A', 'S3'), postLike('A', 'M2', 1)] }));
    await render(<MaterialDetailScreen />);
    const seq = sequence(screen.toJSON() as never);
    const title = at(seq, (s) => s === 'Post A');
    const author = at(seq, (s) => /^ · /.test(s));
    const body = at(seq, (s) => s === 'Body of A');
    const heart = at(seq, (s) => s === '#like-A');
    const comments = at(seq, (s) => s === '#comments');
    expect([title, author, body, heart, comments]).toEqual([...[title, author, body, heart, comments]].sort((a, b) => a - b));
    expect(within(screen.getByTestId('like-row-A')).queryByText(/Teacher Tess/)).toBeNull();
    expect(screen.queryByTestId('liked-by', hidden)).toBeNull();
    expect(screen.queryByText(/Abby Student/, hidden)).toBeNull();
    expect(screen.queryByText(/Mentor Mo/, hidden)).toBeNull();
    expect(within(screen.getByTestId('like-A')).getByText('2')).toBeTruthy();
  });

  it('AC 7: on the post the count is part of the heart button (a tap on it likes)', async () => {
    const s = store('S1', { materialLikes: [postLike('A', 'S2')] });
    setStore(s);
    await render(<MaterialDetailScreen />);
    await act(async () => fireEvent.press(within(screen.getByTestId('like-A')).getByText('1')));
    expect(s.likeMaterial).toHaveBeenCalledWith('A');
  });
});

describe('AC 3: comment card', () => {
  it('name/date and ⋯ in the top row; text; then the like row aligned right; nothing like-related before the text', async () => {
    setStore(store('S1', { materialCommentLikes: [commentLike('c2', 'S2')] }));
    await render(<MaterialDetailScreen />);
    for (const id of ['c1', 'c2', 'c3']) {
      const card = screen.getByTestId(`comment-${id}`);
      const seq = sequence(card as never);
      const body = at(seq, (s) => s === `Comment ${id}`);
      const likeRow = at(seq, (s) => s === `#comment-like-row-${id}`);
      expect(likeRow).toBeGreaterThan(body);
      // Every like-related node comes after the text.
      seq.forEach((s, i) => {
        if (/^#comment-like/.test(s)) expect(i).toBeGreaterThan(body);
      });
      const menu = seq.indexOf(`#comment-menu-${id}`);
      if (menu >= 0) expect(menu).toBeLessThan(body);
      expect(flat(screen.getByTestId(`comment-like-row-${id}`, hidden)).justifyContent).toBe('flex-end');
    }
  });
});

describe('AC 4 / AC 5: count next to the heart, hearts line up', () => {
  it('post: count 4 pt after the heart; the count slot is the same width at 0 and 1 likes', async () => {
    setStore(store('S1', { materialLikes: [postLike('A', 'S2')] }));
    await render(<MaterialsScreen />);
    for (const id of ['A', 'B']) expect(pressableStyle(screen.getByTestId(`like-${id}`)).gap).toBe(4);
    const a = flat(screen.getByTestId('like-count-A'));
    const b = flat(screen.getByTestId('like-count-B'));
    expect(a.minWidth).toBe(COUNT_SLOT);
    expect(b.minWidth).toBe(COUNT_SLOT);
    expect(COUNT_SLOT).toBeGreaterThan(0);
  });

  it('comment: count 4 pt after the heart; the slot stays at 0 likes', async () => {
    setStore(store('S1', { materialCommentLikes: [commentLike('c2', 'S2')] }));
    await render(<MaterialDetailScreen />);
    for (const id of ['c1', 'c2']) {
      const row = screen.getByTestId(`comment-like-row-${id}`, hidden);
      expect(flat(row).gap).toBe(4);
      // The last child of the row is the count slot, present even at 0.
      const kids = (row.children as unknown as { props: { style?: unknown } }[]).filter((k) => typeof k !== 'string');
      expect(flat(kids[kids.length - 1]).minWidth).toBe(COUNT_SLOT);
    }
  });
});

describe('AC 6 / AC 7 / AC 8: comment liking and the plain count', () => {
  it('a tap on a comment count opens nothing and likes nothing', async () => {
    const s = store('S1', { materialCommentLikes: [commentLike('c2', 'S2')] });
    setStore(s);
    await render(<MaterialDetailScreen />);
    const n = screen.getByTestId('comment-likes-c2', hidden);
    expect(n.props.onPress).toBeUndefined();
    await act(async () => fireEvent.press(n));
    expect(s.likeComment).not.toHaveBeenCalled();
    expect(screen.queryByTestId('comment-liked-by', hidden)).toBeNull();
    expect(screen.queryByTestId('liked-by-backdrop', hidden)).toBeNull();
    expect(screen.queryByText(/Liked by|Понравилось/, hidden)).toBeNull();
  });

  it('the heart on someone else\'s comment likes it; on my own it is decoration', async () => {
    const s = store('S1');
    setStore(s);
    await render(<MaterialDetailScreen />);
    await act(async () => fireEvent.press(screen.getByTestId('comment-like-c1')));
    expect(s.likeComment).toHaveBeenCalledWith('c1');
    expect(screen.getByTestId('comment-like-c3', hidden).props.accessibilityRole).toBeUndefined();
  });
});

describe('AC 7: heart touch area at least 44 × 44 pt on iOS and Android', () => {
  it('comment heart: 44 pt high row; hitSlop stays inside the row on both sides', async () => {
    setStore(store('S1', { materialCommentLikes: [commentLike('c1', 'S2')] }));
    await render(<MaterialDetailScreen />);
    const row = screen.getByTestId('comment-like-row-c1', hidden);
    const rs = flat(row);
    expect(rs.minHeight).toBeGreaterThanOrEqual(44);
    const heart = screen.getByTestId('comment-like-c1');
    const slop = heart.props.hitSlop as { left: number; right: number; top: number; bottom: number };
    expect(22 + slop.top + slop.bottom).toBeGreaterThanOrEqual(44);
    // Right of the heart: the 4 pt gap and the count slot, so the right hitSlop is inside the row.
    const room = (rs.gap as number) + COUNT_SLOT + ((rs.paddingRight as number) ?? 0);
    expect(22 + slop.left + Math.min(slop.right, room)).toBeGreaterThanOrEqual(44);
  });

  it('post heart (Blog card and post page): at least 44 pt wide on Android at 0 to 9 likes', async () => {
    setStore(store('S1'));
    await render(<MaterialDetailScreen />);
    const row = flat(screen.getByTestId('like-row-A'));
    const heart = screen.getByTestId('like-A');
    const style = pressableStyle(heart);
    expect(style.minHeight).toBeGreaterThanOrEqual(44);
    // Content: 22 pt heart + gap + the one-digit count slot, plus any own padding.
    const content =
      22 + ((style.gap as number) ?? 0) + COUNT_SLOT + ((style.paddingLeft as number) ?? (style.paddingHorizontal as number) ?? 0) +
      ((style.paddingRight as number) ?? (style.paddingHorizontal as number) ?? 0);
    const rowPadRight = ((row.paddingRight as number) ?? (row.paddingHorizontal as number) ?? (row.padding as number) ?? 0);
    expect(androidWidth(content, heart.props.hitSlop, rowPadRight)).toBeGreaterThanOrEqual(44);
  });
});

describe('AC 9: errors under the like row', () => {
  it('a failed comment like keeps the heart and shows the error at the bottom of the comment card', async () => {
    setStore(store('S1', { likeComment: jest.fn().mockRejectedValue(new Error('Network request failed')) }));
    await render(<MaterialDetailScreen />);
    await act(async () => fireEvent.press(screen.getByTestId('comment-like-c1')));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
    const seq = sequence(screen.getByTestId('comment-c1') as never);
    expect(at(seq, (s) => s === 'Network request failed')).toBeGreaterThan(at(seq, (s) => s === '#comment-like-row-c1'));
    expect(within(screen.getByTestId('comment-like-c1')).getByTestId('icon-heart-outline')).toBeTruthy();
  });

  it('a failed post like shows the error under the like row on the Blog card', async () => {
    setStore(store('S1', { likeMaterial: jest.fn().mockRejectedValue(new Error('Network request failed')) }));
    await render(<MaterialsScreen />);
    await act(async () => fireEvent.press(screen.getByTestId('like-A')));
    expect(await screen.findByText('Network request failed')).toBeTruthy();
    const seq = sequence(screen.toJSON() as never);
    expect(at(seq, (s) => s === 'Network request failed')).toBeGreaterThan(at(seq, (s) => s === '#like-A'));
    expect(within(screen.getByTestId('like-A')).getByTestId('icon-heart-outline')).toBeTruthy();
  });
});

describe('AC 10: screen readers', () => {
  it('own comment: the count reads «N лайка»; someone else\'s: the count is hidden (the heart says it)', async () => {
    setStore(store('S1', { materialCommentLikes: [commentLike('c3', 'S2'), commentLike('c3', 'N', 1), commentLike('c1', 'N')] }));
    await render(
      <I18nContext.Provider value={make('ru')}>
        <MaterialDetailScreen />
      </I18nContext.Provider>,
    );
    expect(screen.getByTestId('comment-likes-c3')).toHaveAccessibleName('2 лайка');
    expect(screen.queryByTestId('comment-likes-c1')).toBeNull();
    expect(screen.getByTestId('comment-likes-c1', hidden)).toBeTruthy();
  });
});
