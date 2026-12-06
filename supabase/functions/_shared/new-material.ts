// ARU-102: the new-material-notifications Edge Function's logic. Called by the triggers from migration 0048 (through
// pg_net) once per inserted Blog post or Knowledge base PDF, with {"type": "blog" | "file", "id": "<id>"} and
// "Authorization: Bearer <secret>". Asks new_material_recipients() who gets the message (the Approved readers of the
// item, except its author, who have New materials on) and sends "New blog post from <author
// name>: <post title>" or "New file in the knowledge base from <author name>: <file name>" through the ARU-48 helper
// in one call, with kind new_material. Nothing is retried. No Deno-only imports, so Jest can test it.
// ARU-227: the same function also sends the two Blog comment pushes (types "comment" and "comment_like", with the
// commenter or liker as "actor"), so they reuse its URL and secret; their rules are in comment-notifications.ts.

import {
  commentMessages,
  type CommentNotificationType,
  type CommentRecipient,
  isCommentNotificationType,
} from './comment-notifications.ts';
import { localizedMessage, type SendResult, type NotificationMessage, withTapData } from './notification.ts';
import { hasTitle, notificationText, notificationTexts } from './notification-texts.ts';
import { timingSafeEqual } from './timing-safe-equal.ts';

export type NewMaterialType = 'blog' | 'file';

/** One row of new_material_recipients(). */
/** item_title is null for a Blog post without a title (ARU-256). */
export type NewMaterialRecipient = { user_id: string; author_name: string; item_title: string | null };

export type NewMaterialDeps = {
  /** Calls new_material_recipients(type, item) with the service role. Throws on a database error. */
  recipients: (type: NewMaterialType, id: string) => Promise<NewMaterialRecipient[]>;
  /**
   * ARU-227: calls comment_notification_recipients(type, item, actor) with the service role. Throws on a database
   * error. Optional, so a caller without it answers 400 to the comment types, as before.
   */
  commentRecipients?: (type: CommentNotificationType, id: string, actor: string | null) => Promise<CommentRecipient[]>;
  /** sendPushMessages() (push.ts, ARU-166) with the service-role client and fetch. */
  send: (messages: NotificationMessage[]) => Promise<SendResult>;
  log?: (line: string) => void;
};

/** What a call returns (and logs), so a call can be checked from net._http_response without a phone. */
export type NewMaterialReport = { recipients: number } & SendResult;

/** The message text, exactly as the story sets it (plain text: names and titles as typed; never the body, link,
 *  description or the PDF). */
export function newMaterialText(type: NewMaterialType, _authorName: string, title: string | null) {
  // ARU-166: no person's name; the author's name is not used (the parameter stays for the existing callers).
  // ARU-256: a Blog post without a title gets the text with no colon and no title.
  if (type === 'blog' && !hasTitle(title)) return notificationText('en', 'newBlogPostNoTitle');
  return notificationText('en', type === 'blog' ? 'newBlogPost' : 'newKnowledgeFile', { title: title ?? '' });
}

/** One message per recipient row. */
export function newMaterialMessages(type: NewMaterialType, rows: NewMaterialRecipient[]): NotificationMessage[] {
  return rows.map((r) =>
    localizedMessage(
      r.user_id,
      'new_material',
      // ARU-256: "New blog post" (no colon, no title) for a post without a title.
      type === 'blog' && !hasTitle(r.item_title)
        ? notificationTexts('newBlogPostNoTitle')
        : notificationTexts(type === 'blog' ? 'newBlogPost' : 'newKnowledgeFile', { title: r.item_title ?? '' }),
    ),
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const empty: SendResult = { sent: 0, skipped: 0, failed: [], removed: 0 };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * The function: 401 unless Authorization is "Bearer <secret>" (AC 9), 400 for a missing or malformed type or id,
 * otherwise look up the recipients and send them all in one call. A failed message is logged and dropped (AC 8).
 */
export async function handleNewMaterialRequest(
  request: Request,
  secret: string,
  deps: NewMaterialDeps,
): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const given = request.headers.get('authorization') ?? '';
  if (!secret || !timingSafeEqual(given, `Bearer ${secret}`)) return new Response('Unauthorized', { status: 401 });

  let body: { type?: unknown; id?: unknown; actor?: unknown } | null = null;
  try {
    body = (await request.json()) as { type?: unknown; id?: unknown; actor?: unknown } | null;
  } catch {
    body = null;
  }
  const type = body?.type;
  const id = body?.id;
  const actor = body?.actor ?? null;
  // ARU-227: "comment" and "comment_like" carry who commented or liked; a like always needs it.
  const comment = isCommentNotificationType(type) && !!deps.commentRecipients;
  const actorOk = actor === null ? type !== 'comment_like' : typeof actor === 'string' && UUID.test(actor);
  if (
    (type !== 'blog' && type !== 'file' && !comment) ||
    typeof id !== 'string' ||
    !UUID.test(id) ||
    (comment && !actorOk)
  ) {
    deps.log?.('new-material: missing or malformed type or id');
    return json({ error: 'type must be "blog" or "file" and id a uuid' }, 400);
  }

  let messages: NotificationMessage[];
  try {
    if (isCommentNotificationType(type)) {
      // A tap opens the post the comment is on (its data is set per row).
      messages = commentMessages(type, await deps.commentRecipients!(type, id, actor as string | null));
    } else {
      // ARU-198: a tap opens the Blog post (material_id) or the Knowledge base file's page (file_id).
      messages = withTapData(
        newMaterialMessages(type as NewMaterialType, await deps.recipients(type as NewMaterialType, id)),
        type === 'blog' ? { material_id: id } : { file_id: id },
      );
    }
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    deps.log?.(`new-material: ${type} ${id}: recipient lookup failed: ${error}`);
    return json({ error }, 500);
  }

  let result: SendResult = empty;
  if (messages.length) {
    try {
      result = await deps.send(messages);
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      result = { ...empty, failed: messages.map((m) => ({ userId: m.userId, error })) };
    }
  }
  const failed = result.failed.map((f) => `${f.userId}: ${f.error}`).join('; ');
  deps.log?.(
    `new-material: ${type} ${id}: ${messages.length} recipient(s), sent ${result.sent}, skipped ${result.skipped}, ` +
      `removed ${result.removed}, failed ${result.failed.length}${failed ? ` (${failed})` : ''}`,
  );
  const report: NewMaterialReport = { recipients: messages.length, ...result };
  return json(report);
}
