/**
 * @jest-environment node
 */
// ARU-227: the two Blog comment pushes, sent by the new-material-notifications function: the request's rules (secret,
// type, id, actor), the texts in English and Russian (the post's title only: no person's name, no comment text), the
// tap data { kind, to, material_id }, and once end to end with the real push sender and a mocked Expo push service
// (the Comments and likes switch, the recipient's language, no phone).
import { commentMessages, type CommentRecipient, isCommentNotificationType } from './comment-notifications';
import { handleNewMaterialRequest, type NewMaterialDeps } from './new-material';
import { type NotificationMessage, type SendResult, SWITCH_COLUMN } from './notification';
import { NOTIFICATION_TEXTS, notificationText } from './notification-texts';
import { sendPushMessages } from './push';
import { pushClient, pushFetch } from './push-test-helpers';

const SECRET = 'mat-secret-123';
const COMMENT = '3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const POST = '7a1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const ACTOR = '9b1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const post = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${SECRET}` }) =>
  new Request('https://x.supabase.co/functions/v1/new-material-notifications', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
const ok: SendResult = { sent: 0, skipped: 0, failed: [], removed: 0 };
const row = (user: string, title = 'Exam tips'): CommentRecipient => ({ user_id: user, material_id: POST, post_title: title });

function deps(rows: CommentRecipient[]) {
  const sent: NotificationMessage[][] = [];
  const logs: string[] = [];
  const d: NewMaterialDeps = {
    recipients: jest.fn(async () => []),
    commentRecipients: jest.fn(async () => rows),
    send: jest.fn(async (messages: NotificationMessage[]) => {
      sent.push(messages);
      return { ...ok, sent: messages.length };
    }),
    log: (line) => logs.push(line),
  };
  return { d, sent, logs };
}

describe('the texts (AC 6, 7, 11)', () => {
  it('are exactly as the story sets them, in English and Russian', () => {
    expect(notificationText('en', 'newComment', { title: 'Exam tips' })).toBe('New comment on your post Exam tips');
    expect(notificationText('ru', 'newComment', { title: 'Exam tips' })).toBe('Новый комментарий к вашему посту Exam tips');
    expect(notificationText('en', 'commentLiked', { title: 'Exam tips' })).toBe('Your comment on Exam tips got a like');
    expect(notificationText('ru', 'commentLiked', { title: 'Exam tips' })).toBe('Ваш комментарий к посту Exam tips понравился');
  });

  it('take only the post title: no placeholder for a name or for the comment', () => {
    for (const id of ['newComment', 'commentLiked'] as const) {
      for (const lang of ['en', 'ru'] as const) {
        expect(NOTIFICATION_TEXTS[id][lang].match(/\{\w+\}/g)).toEqual(['{title}']);
      }
    }
  });

  it('a title with braces is shown as typed', () => {
    expect(commentMessages('comment', [row('A', '{title} & {name}')])[0].text).toBe('New comment on your post {title} & {name}');
  });
});

describe('the messages', () => {
  it('both types use the one kind `comments`, which follows notify_comments', () => {
    expect(SWITCH_COLUMN.comments).toBe('notify_comments');
    expect(commentMessages('comment', [row('A')]).map((m) => [m.userId, m.kind, m.text])).toEqual([
      ['A', 'comments', 'New comment on your post Exam tips'],
    ]);
    expect(commentMessages('comment_like', [row('S')]).map((m) => [m.userId, m.kind, m.text])).toEqual([
      ['S', 'comments', 'Your comment on Exam tips got a like'],
    ]);
  });

  it('carry every language, and data { kind, to, material_id } with strings only (a tap opens the post)', () => {
    const [m] = commentMessages('comment_like', [row('S')]);
    expect(m.texts).toEqual({ en: 'Your comment on Exam tips got a like', ru: 'Ваш комментарий к посту Exam tips понравился' });
    expect(m.data).toEqual({ kind: 'comments', to: 'S', material_id: POST });
    for (const value of Object.values(m.data ?? {})) expect(typeof value).toBe('string');
    // Never a title, a name or text in the data.
    expect(JSON.stringify(m.data)).not.toContain('Exam');
  });

  it('nobody to tell: no message', () => {
    expect(commentMessages('comment', [])).toEqual([]);
  });

  it('knows its two types', () => {
    expect(isCommentNotificationType('comment')).toBe(true);
    expect(isCommentNotificationType('comment_like')).toBe(true);
    for (const other of ['blog', 'file', 'like', '', null, undefined, 1]) expect(isCommentNotificationType(other)).toBe(false);
  });
});

describe('the request', () => {
  it('a new comment: asks for the recipients of that comment and sends the text', async () => {
    const { d, sent, logs } = deps([row('A')]);
    const res = await handleNewMaterialRequest(post({ type: 'comment', id: COMMENT, actor: ACTOR }), SECRET, d);
    expect(res.status).toBe(200);
    expect(d.commentRecipients).toHaveBeenCalledWith('comment', COMMENT, ACTOR);
    expect(d.recipients).not.toHaveBeenCalled();
    expect(sent).toEqual([[{ userId: 'A', kind: 'comments', text: 'New comment on your post Exam tips' }]]);
    expect(sent[0][0].data).toEqual({ kind: 'comments', to: 'A', material_id: POST });
    expect(await res.json()).toEqual({ recipients: 1, sent: 1, skipped: 0, failed: [], removed: 0 });
    // The log has ids and counts only.
    expect(logs.join('\n')).not.toContain('Exam tips');
  });

  it('a like: asks with the liker and sends the like text', async () => {
    const { d, sent } = deps([row('S')]);
    const res = await handleNewMaterialRequest(post({ type: 'comment_like', id: COMMENT, actor: ACTOR }), SECRET, d);
    expect(res.status).toBe(200);
    expect(d.commentRecipients).toHaveBeenCalledWith('comment_like', COMMENT, ACTOR);
    expect(sent[0].map((m) => m.text)).toEqual(['Your comment on Exam tips got a like']);
  });

  it('a comment without an actor is still looked up (the database reads the author from the comment)', async () => {
    const { d } = deps([]);
    expect((await handleNewMaterialRequest(post({ type: 'comment', id: COMMENT }), SECRET, d)).status).toBe(200);
    expect(d.commentRecipients).toHaveBeenCalledWith('comment', COMMENT, null);
  });

  it('AC 8: no recipient (own post, blocked, switch decided later, comment deleted): 200, nothing sent', async () => {
    const { d } = deps([]);
    const res = await handleNewMaterialRequest(post({ type: 'comment_like', id: COMMENT, actor: ACTOR }), SECRET, d);
    expect(res.status).toBe(200);
    expect(d.send).not.toHaveBeenCalled();
    expect(await res.json()).toEqual({ recipients: 0, sent: 0, skipped: 0, failed: [], removed: 0 });
  });

  it.each([
    ['a like with no actor', { type: 'comment_like', id: COMMENT }],
    ['a like with a broken actor', { type: 'comment_like', id: COMMENT, actor: 'someone' }],
    ['a comment with a broken actor', { type: 'comment', id: COMMENT, actor: 42 }],
    ['a broken id', { type: 'comment', id: 'nope', actor: ACTOR }],
    ['no id', { type: 'comment_like', actor: ACTOR }],
    ['another type', { type: 'comment_unlike', id: COMMENT, actor: ACTOR }],
  ])('%s: 400, nothing looked up or sent', async (_name, body) => {
    const { d } = deps([row('A')]);
    expect((await handleNewMaterialRequest(post(body), SECRET, d)).status).toBe(400);
    expect(d.commentRecipients).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });

  it.each([
    ['no Authorization header', {}],
    ['a wrong secret', { authorization: 'Bearer nope' }],
  ])('%s: 401, nothing looked up or sent', async (_name, headers) => {
    const { d } = deps([row('A')]);
    const res = await handleNewMaterialRequest(post({ type: 'comment', id: COMMENT, actor: ACTOR }, headers), SECRET, d);
    expect(res.status).toBe(401);
    expect(d.commentRecipients).not.toHaveBeenCalled();
    expect(d.send).not.toHaveBeenCalled();
  });

  it('the lookup failing: 500, nothing sent', async () => {
    const { d, logs } = deps([row('A')]);
    (d.commentRecipients as jest.Mock).mockRejectedValueOnce(new Error('db down'));
    expect((await handleNewMaterialRequest(post({ type: 'comment', id: COMMENT, actor: ACTOR }), SECRET, d)).status).toBe(500);
    expect(d.send).not.toHaveBeenCalled();
    expect(logs.join('\n')).toContain('recipient lookup failed: db down');
  });

  it('the sender throwing: 200 with the message reported failed', async () => {
    const { d } = deps([row('A')]);
    (d.send as jest.Mock).mockRejectedValueOnce(new Error('push down'));
    const res = await handleNewMaterialRequest(post({ type: 'comment', id: COMMENT, actor: ACTOR }), SECRET, d);
    expect(res.status).toBe(200);
    expect((await res.json()).failed).toEqual([{ userId: 'A', error: 'push down' }]);
  });

  it('a caller without the comment lookup answers 400, and Blog posts and PDFs work as before', async () => {
    const { d } = deps([row('A')]);
    delete d.commentRecipients;
    expect((await handleNewMaterialRequest(post({ type: 'comment', id: COMMENT, actor: ACTOR }), SECRET, d)).status).toBe(400);
    (d.recipients as jest.Mock).mockResolvedValueOnce([{ user_id: 'T', author_name: 'x', item_title: 'Exam tips' }]);
    const res = await handleNewMaterialRequest(post({ type: 'blog', id: POST }), SECRET, d);
    expect(res.status).toBe(200);
    expect(d.recipients).toHaveBeenCalledWith('blog', POST);
    expect((d.send as jest.Mock).mock.calls[0][0].map((m: NotificationMessage) => [m.kind, m.text])).toEqual([
      ['new_material', 'New blog post: Exam tips'],
    ]);
  });
});

describe('with the real push sender: the Comments and likes switch, the language and the phone decide', () => {
  const run = async (
    type: 'comment' | 'comment_like',
    settings: { user_id: string; chat_id: number }[] & Record<string, unknown>[],
    profiles: { id: string; language?: string | null; device_language?: string | null }[] = [],
  ) => {
    const fetchFn = pushFetch();
    const { d } = deps([row('A')]);
    d.send = (messages) => sendPushMessages(pushClient(settings, profiles).client, fetchFn.fetch, messages);
    const res = await handleNewMaterialRequest(post({ type, id: COMMENT, actor: ACTOR }), SECRET, d);
    return { body: await res.json(), fetchFn };
  };

  it('on (and no column yet = on): sent, with the tap data', async () => {
    for (const settings of [{ user_id: 'A', chat_id: 11, notify_comments: true }, { user_id: 'A', chat_id: 11 }]) {
      const { body, fetchFn } = await run('comment', [settings]);
      expect(body).toMatchObject({ recipients: 1, sent: 1, skipped: 0 });
      expect(fetchFn.sent()).toEqual([[11, 'New comment on your post Exam tips']]);
      expect(fetchFn.requests[0].batch[0].data).toEqual({ kind: 'comments', to: 'A', material_id: POST });
    }
  });

  it('AC 8: off: skipped, nothing reaches the push service, whatever the other switches say', async () => {
    for (const type of ['comment', 'comment_like'] as const) {
      const { body, fetchFn } = await run(type, [{ user_id: 'A', chat_id: 11, notify_comments: false, notify_new_material: true }]);
      expect(body).toMatchObject({ recipients: 1, sent: 0, skipped: 1 });
      expect(fetchFn.mock).not.toHaveBeenCalled();
    }
  });

  it('New materials off does not turn these off', async () => {
    const { body } = await run('comment_like', [{ user_id: 'A', chat_id: 11, notify_new_material: false }]);
    expect(body).toMatchObject({ sent: 1, skipped: 0 });
  });

  it('no phone registered: skipped', async () => {
    const { body, fetchFn } = await run('comment', []);
    expect(body).toMatchObject({ recipients: 1, sent: 0, skipped: 1 });
    expect(fetchFn.mock).not.toHaveBeenCalled();
  });

  it('AC 11: the recipient\'s language decides the text', async () => {
    const russian = await run('comment_like', [{ user_id: 'A', chat_id: 11 }], [{ id: 'A', language: 'ru' }]);
    expect(russian.fetchFn.sent()).toEqual([[11, 'Ваш комментарий к посту Exam tips понравился']]);
    const phone = await run('comment', [{ user_id: 'A', chat_id: 11 }], [{ id: 'A', language: null, device_language: 'ru' }]);
    expect(phone.fetchFn.sent()).toEqual([[11, 'Новый комментарий к вашему посту Exam tips']]);
    const english = await run('comment', [{ user_id: 'A', chat_id: 11 }], [{ id: 'A', language: 'en', device_language: 'ru' }]);
    expect(english.fetchFn.sent()).toEqual([[11, 'New comment on your post Exam tips']]);
  });
});
