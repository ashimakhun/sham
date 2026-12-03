// ARU-226: the real StoreProvider against a fake Supabase client. Blog comments load oldest first; comments by people
// I've blocked are left out; adding, editing and deleting go through the database functions and reload the comments
// only; a comment deleted while being edited reloads the list and reports it; errors keep the server's message.
import { act, render } from '@testing-library/react-native';
import { Text } from 'react-native';

import { StoreProvider, useStore } from '@/lib/store';

type DbError = { message: string; code?: string; hint?: string };
const mockState = {
  comments: [] as Record<string, unknown>[],
  commentsError: null as DbError | null,
  blocks: [] as { blocked_id: string }[],
  role: 'student',
  rpcs: [] as { name: string; args: unknown }[],
  rpcErrors: {} as Record<string, DbError>,
  tables: [] as string[],
  orders: [] as string[],
};

jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'insert', 'delete', 'update', 'upsert', 'eq', 'limit', 'lt', 'or', 'in']) q[m] = () => q;
    q.order = (col: string) => {
      if (table === 'material_comments') mockState.orders.push(col);
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown) => {
      mockState.tables.push(table);
      if (table === 'profiles') {
        return resolve({
          data: [
            { id: 'S1', full_name: 'Student Sam', role: mockState.role, access_status: 'approved' },
            { id: 'S2', full_name: 'Student Sue', role: 'student', access_status: 'approved' },
          ],
          error: null,
        });
      }
      if (table === 'material_comments') {
        return resolve(mockState.commentsError ? { data: null, error: mockState.commentsError } : { data: mockState.comments, error: null });
      }
      if (table === 'user_blocks') return resolve({ data: mockState.blocks, error: null });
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
        if (mockState.rpcErrors[name]) return Promise.resolve({ data: null, error: mockState.rpcErrors[name] });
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

const row = (id: string, author: string | null, minute: number, over: Record<string, unknown> = {}) => ({
  id,
  material_id: 'A',
  author_id: author,
  body: `Comment ${id}`,
  created_at: `2026-10-25T10:0${minute}:00.000Z`,
  updated_at: `2026-10-25T10:0${minute}:00.000Z`,
  ...over,
});
const commentRpcs = () => mockState.rpcs.filter((r) => /material_comment|delete_content/.test(r.name));
const commentLoads = () => mockState.tables.filter((t) => t === 'material_comments').length;
const otherLoads = () => mockState.tables.filter((t) => t === 'materials').length;

beforeEach(() => {
  mockState.comments = [];
  mockState.commentsError = null;
  mockState.blocks = [];
  mockState.role = 'student';
  mockState.rpcs = [];
  mockState.rpcErrors = {};
  mockState.tables = [];
  mockState.orders = [];
});

it('loads comments oldest first, mapped (a deleted account has no author)', async () => {
  mockState.comments = [row('c1', 'S2', 1), row('c2', null, 2, { updated_at: '2026-10-26T08:00:00.000Z' })];
  await mount();
  expect(mockState.orders.slice(0, 2)).toEqual(['created_at', 'id']);
  expect(store.materialComments).toEqual([
    { id: 'c1', materialId: 'A', authorId: 'S2', body: 'Comment c1', createdAt: '2026-10-25T10:01:00.000Z', updatedAt: '2026-10-25T10:01:00.000Z' },
    { id: 'c2', materialId: 'A', authorId: null, body: 'Comment c2', createdAt: '2026-10-25T10:02:00.000Z', updatedAt: '2026-10-26T08:00:00.000Z' },
  ]);
});

it('before the migration runs (or offline) there are no comments and the rest still loads', async () => {
  mockState.commentsError = { message: 'relation "material_comments" does not exist', code: '42P01' };
  await mount();
  expect(store.materialComments).toEqual([]);
  expect(store.currentUser?.name).toBe('Student Sam');
});

it('AC 11: comments by people I blocked are left out; a deleted account\'s stay; unblocking shows them again', async () => {
  mockState.comments = [row('mine', 'S1', 1), row('sue', 'S2', 2), row('gone', null, 3)];
  mockState.blocks = [{ blocked_id: 'S2' }];
  await mount();
  expect(store.materialComments.map((c) => c.id)).toEqual(['mine', 'gone']);
  mockState.blocks = [];
  await act(async () => {
    await store.unblockUser('S2');
  });
  expect(store.materialComments.map((c) => c.id)).toEqual(['mine', 'sue', 'gone']);
  mockState.blocks = [{ blocked_id: 'S2' }];
  await act(async () => {
    await store.blockUser('S2');
  });
  expect(store.materialComments.map((c) => c.id)).toEqual(['mine', 'gone']);
});

it('AC 2: adding calls add_material_comment() and reloads only the comments', async () => {
  await mount();
  const [loads, others] = [commentLoads(), otherLoads()];
  mockState.comments = [row('new', 'S1', 5, { body: 'Hello' })];
  await act(async () => {
    await store.addMaterialComment('A', '  Hello  ');
  });
  // The database trims; the text goes as typed.
  expect(commentRpcs()).toEqual([{ name: 'add_material_comment', args: { material: 'A', new_body: '  Hello  ' } }]);
  expect(store.materialComments.map((c) => c.body)).toEqual(['Hello']);
  expect(commentLoads()).toBe(loads + 1);
  expect(otherLoads()).toBe(others);
});

it.each([
  ['AC 3: blank', { message: "A comment can't be empty.", code: '23514', hint: 'sham:comment_empty' }],
  ['AC 3: too long', { message: 'A comment can be at most 10,000 characters.', code: '22001', hint: 'sham:comment_too_long' }],
  [
    'AC 9: a listed word',
    { message: "This text contains words that aren't allowed. Please change it.", code: '23514', hint: 'sham:text_not_allowed' },
  ],
  ['the post was deleted', { message: 'This post no longer exists.', code: 'P0002', hint: 'sham:comment_post_not_found' }],
  ['offline', { message: 'TypeError: Network request failed' }],
])('a refused add (%s) throws the message and adds nothing', async (_case, error) => {
  mockState.rpcErrors.add_material_comment = error;
  await mount();
  await expect(store.addMaterialComment('A', 'x')).rejects.toThrow(error.message);
  expect(store.materialComments).toEqual([]);
});

it('AC 4: editing calls update_material_comment() and reloads the comments', async () => {
  mockState.comments = [row('c1', 'S1', 1)];
  await mount();
  mockState.comments = [row('c1', 'S1', 1, { body: 'Changed', updated_at: '2026-10-26T08:00:00.000Z' })];
  await act(async () => {
    await store.updateMaterialComment('c1', 'Changed');
  });
  expect(commentRpcs()).toEqual([{ name: 'update_material_comment', args: { comment: 'c1', new_body: 'Changed' } }]);
  expect(store.materialComments[0]).toEqual(expect.objectContaining({ body: 'Changed', updatedAt: '2026-10-26T08:00:00.000Z' }));
});

it('a comment deleted while being edited: the error says so and the list is reloaded', async () => {
  mockState.comments = [row('c1', 'S1', 1), row('c2', 'S2', 2)];
  await mount();
  expect(store.materialComments).toHaveLength(2);
  mockState.comments = [row('c2', 'S2', 2)];
  mockState.rpcErrors.update_material_comment = { message: 'This comment no longer exists.', code: 'P0002', hint: 'sham:comment_not_found' };
  let message = '';
  await act(async () => {
    await store.updateMaterialComment('c1', 'Too late').catch((e: Error) => (message = e.message));
  });
  expect(message).toBe('This comment no longer exists.');
  expect(store.materialComments.map((c) => c.id)).toEqual(['c2']);
});

it('AC 4 / 7: an edit by someone else is refused with the server\'s message; nothing is reloaded as changed', async () => {
  mockState.comments = [row('c2', 'S2', 2)];
  mockState.rpcErrors.update_material_comment = { message: 'Only the author can edit this comment.', code: '42501', hint: 'sham:comment_author_only' };
  await mount();
  await expect(store.updateMaterialComment('c2', 'Hijack')).rejects.toThrow('Only the author can edit this comment.');
  expect(store.materialComments.map((c) => c.body)).toEqual(['Comment c2']);
});

it('AC 5: deleting calls delete_material_comment() and reloads the comments', async () => {
  mockState.comments = [row('c1', 'S1', 1), row('c2', 'S2', 2)];
  await mount();
  mockState.comments = [row('c2', 'S2', 2)];
  await act(async () => {
    await store.deleteMaterialComment('c1');
  });
  expect(commentRpcs()).toEqual([{ name: 'delete_material_comment', args: { comment: 'c1' } }]);
  expect(store.materialComments.map((c) => c.id)).toEqual(['c2']);
});

it('deleting a comment that is already gone is not an error', async () => {
  mockState.comments = [row('c1', 'S1', 1)];
  await mount();
  mockState.comments = [];
  mockState.rpcErrors.delete_material_comment = { message: 'This comment no longer exists.', code: 'P0002', hint: 'sham:comment_not_found' };
  await act(async () => {
    await store.deleteMaterialComment('c1');
  });
  expect(store.materialComments).toEqual([]);
});

it('AC 7: a refused delete throws the server\'s message and keeps the comment', async () => {
  mockState.comments = [row('c2', 'S2', 2)];
  const message = "Only the comment's author, the post's author or the teacher can delete this comment.";
  mockState.rpcErrors.delete_material_comment = { message, code: '42501', hint: 'sham:comment_delete_role' };
  await mount();
  await expect(store.deleteMaterialComment('c2')).rejects.toThrow(message);
  expect(store.materialComments.map((c) => c.id)).toEqual(['c2']);
});

it('refreshMaterialComments() refetches the comments only, and keeps what is loaded when it fails', async () => {
  mockState.comments = [row('c1', 'S2', 1)];
  await mount();
  const others = otherLoads();
  mockState.comments = [row('c1', 'S2', 1), row('c2', 'S2', 2)];
  await act(async () => {
    await store.refreshMaterialComments();
  });
  expect(store.materialComments.map((c) => c.id)).toEqual(['c1', 'c2']);
  expect(otherLoads()).toBe(others);
  mockState.commentsError = { message: 'TypeError: Network request failed' };
  await act(async () => {
    await store.refreshMaterialComments();
  });
  expect(store.materialComments.map((c) => c.id)).toEqual(['c1', 'c2']);
});

it('AC 10: the teacher\'s Delete content on a Blog comment report goes through delete_content(), then closes the report', async () => {
  mockState.role = 'teacher';
  mockState.comments = [row('c2', 'S2', 2)];
  await mount();
  mockState.comments = [];
  await act(async () => {
    await store.deleteReportedContent({
      id: 'r1',
      reporterId: 'S2',
      kind: 'blog_comment',
      contentId: 'c2',
      authorId: 'S2',
      title: 'Post A',
      text: 'Comment c2',
      reason: 'offensive',
      status: 'open',
      createdAt: '2026-10-26T10:00:00.000Z',
      resolvedById: null,
    });
  });
  expect(mockState.rpcs.filter((r) => /delete_content|resolve_report/.test(r.name))).toEqual([
    { name: 'delete_content', args: { kind: 'blog_comment', content: 'c2' } },
    { name: 'resolve_report', args: { report: 'r1', new_status: 'removed' } },
  ]);
  expect(store.materialComments).toEqual([]);
});
