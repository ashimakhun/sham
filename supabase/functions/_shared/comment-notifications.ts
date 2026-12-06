// ARU-227: the pushes for Blog comments, sent by the new-material-notifications Edge Function (new-material.ts routes
// the two types here). Called by the triggers from migration 0091 (through pg_net) with
// {"type": "comment", "id": "<comment id>", "actor": "<commenter>"} once per new comment, and
// {"type": "comment_like", "id": "<comment id>", "actor": "<liker>"} once per first like of a person on a comment.
// comment_notification_recipients() decides who gets it at that moment: the post's author (a new comment) or the
// comment's author (a like), Approved, in the same workspace, not the person who commented or liked, and not someone
// who blocked that person; a deleted comment gives nobody. The sender (push.ts) then checks the recipient's
// Comments and likes switch and phones. The texts carry the post's title only: never a person's name, never the
// comment's text. No Deno-only imports, so Jest can test it.

import { localizedMessage, type NotificationMessage, withTapData } from './notification.ts';
import { hasTitle, notificationTexts } from './notification-texts.ts';

export type CommentNotificationType = 'comment' | 'comment_like';

/** One row of comment_notification_recipients(). */
/** post_title is null for a post without a title (ARU-256). */
export type CommentRecipient = { user_id: string; material_id: string; post_title: string | null };

export const isCommentNotificationType = (type: unknown): type is CommentNotificationType =>
  type === 'comment' || type === 'comment_like';

/**
 * One message per recipient row, kind `comments` (the Comments and likes switch), in every language. A tap opens the
 * post (AC 9): data { kind, to, material_id }.
 */
export function commentMessages(type: CommentNotificationType, rows: CommentRecipient[]): NotificationMessage[] {
  return rows.flatMap((r) =>
    withTapData(
      [
        localizedMessage(
          r.user_id,
          'comments',
          // ARU-256: a post without a title gets the text that names no title.
          hasTitle(r.post_title)
            ? notificationTexts(type === 'comment' ? 'newComment' : 'commentLiked', { title: r.post_title })
            : notificationTexts(type === 'comment' ? 'newCommentNoTitle' : 'commentLikedNoTitle'),
        ),
      ],
      { material_id: r.material_id },
    ),
  );
}
