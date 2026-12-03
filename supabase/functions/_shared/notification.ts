// The notification message every Edge Function builds and sends as push (_shared/push.ts). Moved here from the old
// old sender file by ARU-171; the kinds, the message shape and the result counts are unchanged.
// No Deno-only imports, so Jest can test it.

export type NotificationKind = 'meeting_started' | 'chat_message' | 'homework_reviewed' | 'new_homework' | 'new_account'
  | 'homework_submitted'
  | 'general_chat'
  | 'new_material'
  | 'photo_deletion'
  | 'meeting_notes'
  // ARU-193: a manual homework reminder; it follows the Homework due soon switch (no switch of its own).
  | 'homework_reminder'
  // ARU-199: the daily 18:00 homework reminder (its own switch, Daily homework reminder).
  | 'daily_homework'
  // ARU-227: a new comment on my Blog post and a like on my comment (one switch, Comments and likes).
  | 'comments';

import type { NotificationLanguage } from './notification-texts.ts';

/**
 * `text` is the English text. ARU-110: a message built from the catalog also carries `texts` (every language), and
 * each recipient gets the one for their language; without it, `text` is sent.
 */
export type NotificationMessage = {
  userId: string;
  kind: NotificationKind;
  text: string;
  readonly texts?: Partial<Record<NotificationLanguage, string>>;
  /**
   * ARU-198: what a tap opens (the push's `data`): the kind, the ids of the screen's item and the recipient's own
   * account id (`to`), all strings. Never a name, a title, message text or a comment (AC 11). Non-enumerable, like
   * `texts`, so the message still reads, logs and compares as { userId, kind, text }.
   */
  readonly data?: TapData;
};

/** ARU-198: the data a push carries for the app to open its screen (AC 11): kind, ids and the recipient's id. */
export type TapData = { kind: NotificationKind; to: string } & Record<string, string>;

/**
 * ARU-198: the tap target of each message: `ids` are the ids its screen needs (string values only; an empty or
 * missing id is left out). `null` ids = the target is unknown (a lookup failed): the message goes without data, so a
 * tap just opens the app (Edge cases). The recipients and the texts are never changed (AC 12).
 */
export function withTapData(
  messages: NotificationMessage[],
  ids: Record<string, string | null | undefined> | null,
): NotificationMessage[] {
  if (!ids) return messages;
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(ids)) {
    if (typeof value === 'string' && value) clean[key] = value;
  }
  for (const m of messages) {
    const data: TapData = { ...clean, kind: m.kind, to: m.userId };
    Object.defineProperty(m, 'data', { value: data, enumerable: false, configurable: true });
  }
  return messages;
}

/**
 * ARU-110: a message in every language. `texts` is attached as a non-enumerable property, so the message still reads,
 * logs and compares as { userId, kind, text } (the English text); a copy without it is English.
 */
export function localizedMessage(
  userId: string,
  kind: NotificationKind,
  texts: Record<NotificationLanguage, string>,
): NotificationMessage {
  const message: NotificationMessage = { userId, kind, text: texts.en };
  Object.defineProperty(message, 'texts', { value: texts, enumerable: false });
  return message;
}

export type SendResult = {
  /** Messages accepted by at least one of the recipient's phones. */
  sent: number;
  /** Messages not sent because the recipient has that kind turned off or no phone registered. */
  skipped: number;
  /** Messages that still failed after the retries of this call (never retried by a later call). */
  failed: { userId: string; error: string }[];
  /** Phone registrations deleted because the push service said the device is no longer registered. */
  removed: number;
};

/** Which notification_settings column turns each kind on or off. */
export const SWITCH_COLUMN: Record<NotificationKind, string> = {
  meeting_started: 'notify_meeting_started',
  new_homework: 'notify_new_homework',
  homework_reviewed: 'notify_homework_reviewed',
  chat_message: 'notify_chat_message',
  new_account: 'notify_new_account',
  homework_submitted: 'notify_homework_submitted',
  general_chat: 'notify_general_chat',
  new_material: 'notify_new_material',
  photo_deletion: 'notify_photo_deletion',
  meeting_notes: 'notify_meeting_notes',
  homework_reminder: 'notify_homework_due',
  daily_homework: 'notify_daily_homework',
  comments: 'notify_comments',
};
