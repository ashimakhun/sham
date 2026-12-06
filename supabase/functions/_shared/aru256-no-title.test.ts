/**
 * @jest-environment node
 */
// ARU-256: the pushes for a Blog post without a title. A null, missing or blank title picks the no-title text
// (AC 10-12); a titled post keeps the existing text; a Knowledge base file is unchanged; a tap still opens the post
// (AC 13).
import { commentMessages, type CommentRecipient } from './comment-notifications';
import { handleNewMaterialRequest, newMaterialMessages, newMaterialText, type NewMaterialDeps, type NewMaterialRecipient } from './new-material';
import type { NotificationMessage, SendResult } from './notification';
import { hasTitle, NOTIFICATION_TEXTS, notificationText } from './notification-texts';

const SECRET = 'mat-secret-123';
const POST = '7a1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const COMMENT = '3c1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const ACTOR = '9b1d2e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const NO_TITLE: [string, string | null][] = [
  ['null', null],
  ['an empty string', ''],
  ['only spaces', '   '],
];
const reader = (title: string | null): NewMaterialRecipient => ({ user_id: 'A', author_name: 'Mentor Max', item_title: title });
const commenter = (title: string | null): CommentRecipient => ({ user_id: 'A', material_id: POST, post_title: title });
const request = (body: unknown) =>
  new Request('https://x.supabase.co/functions/v1/new-material-notifications', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${SECRET}` },
    body: JSON.stringify(body),
  });
const ok: SendResult = { sent: 0, skipped: 0, failed: [], removed: 0 };

describe('the texts', () => {
  it('are exactly as the story sets them, in English and Russian', () => {
    expect(notificationText('en', 'newBlogPostNoTitle')).toBe('New blog post');
    expect(notificationText('ru', 'newBlogPostNoTitle')).toBe('Новая запись в блоге');
    expect(notificationText('en', 'newCommentNoTitle')).toBe('New comment on your post');
    expect(notificationText('ru', 'newCommentNoTitle')).toBe('Новый комментарий к вашему посту');
    expect(notificationText('en', 'commentLikedNoTitle')).toBe('Your comment on a post got a like');
    expect(notificationText('ru', 'commentLikedNoTitle')).toBe('Ваш комментарий к посту понравился');
  });

  it('have no placeholder, no colon and a note', () => {
    for (const id of ['newBlogPostNoTitle', 'newCommentNoTitle', 'commentLikedNoTitle'] as const) {
      for (const lang of ['en', 'ru'] as const) expect(NOTIFICATION_TEXTS[id][lang]).not.toMatch(/[{}:]/);
      expect(NOTIFICATION_TEXTS[id].note).toMatch(/ · /);
    }
  });

  it('the texts for a titled post are unchanged', () => {
    expect(notificationText('ru', 'newBlogPost', { title: 'Урок 3' })).toBe('Новая запись в блоге: Урок 3');
    expect(notificationText('en', 'newBlogPost', { title: 'Lesson 3' })).toBe('New blog post: Lesson 3');
    expect(notificationText('en', 'newComment', { title: 'Lesson 3' })).toBe('New comment on your post Lesson 3');
    expect(notificationText('en', 'commentLiked', { title: 'Lesson 3' })).toBe('Your comment on Lesson 3 got a like');
  });

  it('hasTitle: null, undefined, empty and only spaces are no title', () => {
    expect([null, undefined, '', '  ', '\n'].map(hasTitle)).toEqual([false, false, false, false, false]);
    expect(hasTitle('Lesson 3')).toBe(true);
  });
});

describe.each(NO_TITLE)('a post whose title is %s', (_case, title) => {
  it('AC 10: a new post reads "New blog post", with no colon', () => {
    const [message] = newMaterialMessages('blog', [reader(title)]);
    expect(message.text).toBe('New blog post');
    expect(message.texts).toEqual({ en: 'New blog post', ru: 'Новая запись в блоге' });
    expect(message.kind).toBe('new_material');
    expect(newMaterialText('blog', 'Mentor Max', title)).toBe('New blog post');
  });

  it('AC 11: a new comment reads "New comment on your post"', () => {
    const [message] = commentMessages('comment', [commenter(title)]);
    expect(message.texts).toEqual({ en: 'New comment on your post', ru: 'Новый комментарий к вашему посту' });
    expect(message.kind).toBe('comments');
  });

  it('AC 12: a liked comment reads "Your comment on a post got a like"', () => {
    const [message] = commentMessages('comment_like', [commenter(title)]);
    expect(message.texts).toEqual({ en: 'Your comment on a post got a like', ru: 'Ваш комментарий к посту понравился' });
  });

  it('no text says null or undefined, or ends with a space or a colon', () => {
    const all = [
      ...newMaterialMessages('blog', [reader(title)]),
      ...commentMessages('comment', [commenter(title)]),
      ...commentMessages('comment_like', [commenter(title)]),
    ].flatMap((m) => Object.values(m.texts ?? { en: m.text }));
    for (const text of all) {
      expect(text).not.toMatch(/null|undefined/);
      expect(text).toBe(text.trim());
      expect(text).not.toMatch(/:$/);
    }
  });
});

describe('titled posts and files', () => {
  it('a titled post keeps its title in all three texts', () => {
    expect(newMaterialMessages('blog', [reader('Lesson 3')])[0].texts).toEqual({
      en: 'New blog post: Lesson 3',
      ru: 'Новая запись в блоге: Lesson 3',
    });
    expect(commentMessages('comment', [commenter('Lesson 3')])[0].texts?.ru).toBe('Новый комментарий к вашему посту Lesson 3');
    expect(commentMessages('comment_like', [commenter('Lesson 3')])[0].texts?.ru).toBe('Ваш комментарий к посту Lesson 3 понравился');
  });

  it('a Knowledge base file is unchanged (its name is required)', () => {
    expect(newMaterialMessages('file', [reader('Notes.pdf')])[0].texts?.en).toBe('New file in the knowledge base: Notes.pdf');
    expect(newMaterialText('file', 'Mentor Max', 'Notes.pdf')).toBe('New file in the knowledge base: Notes.pdf');
  });
});

describe('the function, end to end (AC 10-13)', () => {
  function deps(readers: NewMaterialRecipient[], commenters: CommentRecipient[]) {
    const sent: NotificationMessage[][] = [];
    const d: NewMaterialDeps = {
      recipients: jest.fn(async () => readers),
      commentRecipients: jest.fn(async () => commenters),
      send: jest.fn(async (messages: NotificationMessage[]) => {
        sent.push(messages);
        return { ...ok, sent: messages.length };
      }),
    };
    return { d, sent };
  }

  it('a new post without a title: "New blog post", and a tap opens the post', async () => {
    const { d, sent } = deps([reader(null)], []);
    const response = await handleNewMaterialRequest(request({ type: 'blog', id: POST }), SECRET, d);
    expect(response.status).toBe(200);
    expect(sent[0]).toHaveLength(1);
    expect(sent[0][0].texts).toEqual({ en: 'New blog post', ru: 'Новая запись в блоге' });
    expect(sent[0][0].data).toMatchObject({ material_id: POST });
  });

  it.each([
    ['comment', 'New comment on your post'],
    ['comment_like', 'Your comment on a post got a like'],
  ])('a %s on a post without a title: "%s", and a tap opens the post', async (type, text) => {
    const { d, sent } = deps([], [commenter(null)]);
    const response = await handleNewMaterialRequest(request({ type, id: COMMENT, actor: ACTOR }), SECRET, d);
    expect(response.status).toBe(200);
    expect(sent[0][0].texts?.en).toBe(text);
    expect(sent[0][0].data).toMatchObject({ material_id: POST });
  });
});
