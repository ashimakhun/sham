// ARU-227: the real StoreProvider against a fake Supabase client. Comment likes load newest first with everything
// else and again with the comments; liking inserts only the comment id (the database sets the user and the time);
// unliking deletes only my own like; both reload the likes only; a double like is fine; a refusal keeps the server's
// message; the Comments and likes switch reads as on without a row and saves as kind `comments`.
import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { StoreProvider, useStore } from '@/lib/store';

type DbError = { message: string; code?: string; hint?: string };
const mockState = {
  likes: [] as Record<string, unknown>[],
  likesError: null as DbError | null,
  insertError: null as DbError | null,
  deleteError: null as DbError | null,
  settings: [] as Record<string, unknown>[],
  writes: [] as { table: string; op: string; value?: unknown; filters: [string, unknown][] }[],
  tables: [] as string[],
  rpcs: [] as { name: string; args: unknown }[],
};

jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    const q: Record<string, unknown> = {};
    let op = 'select';
    let value: unknown;
    const filters: [string, unknown][] = [];
    for (const m of ['select', 'update', 'upsert', 'limit', 'lt', 'or', 'in', 'order']) q[m] = () => q;
    q.insert = (v: unknown) => {
      op = 'insert';
      value = v;
      return q;
    };
    q.delete = () => {
      op = 'delete';
      return q;
    };
    q.eq = (col: string, v: unknown) => {
      filters.push([col, v]);
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown) => {
      if (op === 'select') mockState.tables.push(table);
      else mockState.writes.push({ table, op, value, filters });
      if (table === 'profiles') {
        return resolve({ data: [{ id: 'S1', full_name: 'Student Sam', role: 'student', access_status: 'approved' }], error: null });
      }
      if (table === 'material_comment_likes') {
        if (op === 'insert') return resolve({ data: null, error: mockState.insertError });
        if (op === 'delete') return resolve({ data: null, error: mockState.deleteError });
        return resolve(mockState.likesError ? { data: null, error: mockState.likesError } : { data: mockState.likes, error: null });
      }
      if (table === 'notification_settings') return resolve({ data: mockState.settings, error: null });
      return resolve({ data: [], error: null });
    };
    return q;
  };
  const c: Record<string, unknown> = {};
  c.on = () => c;
  c.subscribe = () => c;
  return {
    supabase: {
      auth: {
        getSession: () => ok({ session: { user: { id: 'S1' } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => query(table),
      rpc: (name: string, args: unknown) => {
        mockState.rpcs.push({ name, args });
        return ok([]);
      },
      channel: () => c,
      removeChannel: () => {},
      storage: { from: () => ({ createSignedUrls: () => ok([]) }) },
    },
  };
});

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return <Text>{store.currentUser?.name}</Text>;
}

async function mount() {
  await render(
    <StoreProvider>
      <Probe />
    </StoreProvider>,
  );
  await act(async () => {});
  await act(async () => {});
}

const row = (comment: string, user: string, minute: number) => ({
  comment_id: comment,
  user_id: user,
  created_at: `2026-11-26T09:0${minute}:00.000Z`,
});
const likeLoads = () => mockState.tables.filter((t) => t === 'material_comment_likes').length;
const loadsOf = (table: string) => mockState.tables.filter((t) => t === table).length;
const likeWrites = () => mockState.writes.filter((w) => w.table === 'material_comment_likes');

beforeEach(() => {
  mockState.likes = [];
  mockState.likesError = null;
  mockState.insertError = null;
  mockState.deleteError = null;
  mockState.settings = [];
  mockState.writes = [];
  mockState.tables = [];
  mockState.rpcs = [];
});

it('loads the likes with everything else, mapped', async () => {
  mockState.likes = [row('c1', 'S2', 2), row('c1', 'M', 1)];
  await mount();
  expect(store.materialCommentLikes).toEqual([
    { commentId: 'c1', userId: 'S2', createdAt: '2026-11-26T09:02:00.000Z' },
    { commentId: 'c1', userId: 'M', createdAt: '2026-11-26T09:01:00.000Z' },
  ]);
});

it('before migration 0091 (no table) the app loads with no likes', async () => {
  mockState.likesError = { message: 'relation "material_comment_likes" does not exist', code: '42P01' };
  await mount();
  expect(store.currentUser?.id).toBe('S1');
  expect(store.materialCommentLikes).toEqual([]);
});

it('opening a post reloads the comments and their likes, and nothing else', async () => {
  await mount();
  const before = { likes: likeLoads(), comments: loadsOf('material_comments'), materials: loadsOf('materials') };
  mockState.likes = [row('c1', 'S2', 1)];
  await act(async () => {
    await store.refreshMaterialComments();
  });
  expect(likeLoads()).toBe(before.likes + 1);
  expect(loadsOf('material_comments')).toBe(before.comments + 1);
  expect(loadsOf('materials')).toBe(before.materials);
  expect(store.materialCommentLikes).toHaveLength(1);
});

it('AC 2: liking sends only the comment id and reloads the likes only', async () => {
  await mount();
  const before = { likes: likeLoads(), comments: loadsOf('material_comments'), materials: loadsOf('materials') };
  mockState.likes = [row('c1', 'S1', 1)];
  await act(async () => {
    await store.likeComment('c1');
  });
  expect(likeWrites()).toEqual([{ table: 'material_comment_likes', op: 'insert', value: { comment_id: 'c1' }, filters: [] }]);
  expect(likeLoads()).toBe(before.likes + 1);
  expect(loadsOf('material_comments')).toBe(before.comments);
  expect(loadsOf('materials')).toBe(before.materials);
  expect(store.materialCommentLikes).toEqual([{ commentId: 'c1', userId: 'S1', createdAt: '2026-11-26T09:01:00.000Z' }]);
});

it('AC 2: a like that is already saved (duplicate key) is fine', async () => {
  await mount();
  mockState.insertError = { message: 'duplicate key value violates unique constraint', code: '23505' };
  await act(async () => {
    await expect(store.likeComment('c1')).resolves.toBeUndefined();
  });
});

it('AC 2: unliking deletes only my own like of that comment', async () => {
  mockState.likes = [row('c1', 'S1', 1), row('c1', 'S2', 2)];
  await mount();
  mockState.likes = [row('c1', 'S2', 2)];
  await act(async () => {
    await store.unlikeComment('c1');
  });
  expect(likeWrites()).toEqual([
    {
      table: 'material_comment_likes',
      op: 'delete',
      value: undefined,
      filters: [
        ['comment_id', 'c1'],
        ['user_id', 'S1'],
      ],
    },
  ]);
  expect(store.materialCommentLikes.map((l) => l.userId)).toEqual(['S2']);
});

it.each([
  ['my own comment', { message: "You can't like your own comment.", code: '42501', hint: 'sham:comment_like_own' }],
  ['the comment was deleted', { message: 'insert or update on table violates foreign key constraint', code: '23503' }],
])('AC 3: a refused like (%s) throws the server\'s message and keeps what is loaded', async (_name, error) => {
  mockState.likes = [row('c2', 'S2', 1)];
  await mount();
  mockState.insertError = error;
  const loads = likeLoads();
  await act(async () => {
    await expect(store.likeComment('c1')).rejects.toThrow(error.message);
  });
  expect(likeLoads()).toBe(loads);
  expect(store.materialCommentLikes).toHaveLength(1);
});

it('a failed unlike throws and keeps the like', async () => {
  mockState.likes = [row('c1', 'S1', 1)];
  await mount();
  mockState.deleteError = { message: 'This belongs to another workspace.', code: '42501', hint: 'sham:workspace_mismatch' };
  await act(async () => {
    await expect(store.unlikeComment('c1')).rejects.toThrow('This belongs to another workspace.');
  });
  expect(store.materialCommentLikes).toHaveLength(1);
});

describe('AC 5: the Comments and likes switch', () => {
  it('reads as on with no settings row, and with a row from before the migration', async () => {
    await mount();
    await act(async () => {
      await store.loadNotificationSettings();
    });
    expect(store.notificationSettings?.comments).toBe(true);
    mockState.settings = [{ user_id: 'S1', notify_new_material: false }];
    await act(async () => {
      await store.loadNotificationSettings();
    });
    expect(store.notificationSettings?.comments).toBe(true);
    expect(store.notificationSettings?.new_material).toBe(false);
  });

  it('off is read from notify_comments, and saving calls set_notification with kind comments', async () => {
    mockState.settings = [{ user_id: 'S1', notify_comments: false }];
    await mount();
    await act(async () => {
      await store.loadNotificationSettings();
    });
    expect(store.notificationSettings?.comments).toBe(false);
    expect(store.notificationSettings?.new_material).toBe(true);
    await act(async () => {
      await store.setNotification('comments', true);
    });
    expect(mockState.rpcs.filter((r) => r.name === 'set_notification')).toEqual([
      { name: 'set_notification', args: { kind: 'comments', enabled: true } },
    ]);
    expect(store.notificationSettings?.comments).toBe(true);
    expect(store.notificationSettings?.new_material).toBe(true);
  });
});
