// ARU-110: the notification texts in English and Russian, sent as push since ARU-166 (this file was telegram-texts.ts
// until ARU-171 removed Telegram). Since ARU-166 no text names a person (AC 10): it says what happened and where.
// Each text has a note (which notification, when it's sent) for the product owner's spreadsheet. Kept apart from the
// app catalog (src/i18n), which Edge Functions can't import. notification-texts.test.ts checks every text has both
// languages and a note, and the same {placeholders}. A later notification kind adds its texts here.

export type NotificationLanguage = 'en' | 'ru';

type Entry = { en: string; ru: string; note: string };

export const NOTIFICATION_TEXTS = {
  meetingStarted: {
    en: '{course} meeting has started',
    ru: 'Встреча курса {course} началась',
    note: 'Meeting started · to every listener when a meeting of the course starts',
  },
  chatMessage: {
    en: 'New message in the {course} chat',
    ru: 'Новое сообщение в чате курса {course}',
    note: 'Chat messages · to the course chat members (not the sender) for each new message',
  },
  generalChat: {
    en: 'New message in the general chat',
    ru: 'Новое сообщение в общем чате',
    note: 'General chat · to everyone (not the sender) for each new general chat message',
  },
  homeworkReviewed: {
    en: 'Your homework for {course} was reviewed',
    ru: 'Ваше домашнее задание по курсу {course} проверено',
    note: 'Homework reviewed · to the student when a mentor or the teacher checks their homework',
  },
  newHomework: {
    en: 'New homework assigned to you in {course}',
    ru: 'Вам задано новое домашнее задание по курсу {course}',
    note: 'New homework · to the listeners when homework is assigned to a completed meeting',
  },
  homeworkSubmitted: {
    en: 'New homework to check in {course}: {assignment}',
    ru: 'Новое домашнее задание на проверку по курсу {course}: {assignment}',
    note: 'Homework submitted · to the course owner when a listener sends homework (push; names no person, ARU-166)',
  },
  newAccount: {
    en: 'New account waiting for your approval. Open Sham → Manage roles to accept or decline.',
    ru: 'Новый аккаунт ждёт вашего подтверждения. Откройте Sham → Управление ролями, чтобы принять или отклонить.',
    note: 'New accounts · to the teacher when someone signs up (push; names no person, ARU-166)',
  },
  newBlogPost: {
    en: 'New blog post: {title}',
    ru: 'Новая запись в блоге: {title}',
    note: 'New materials · to everyone who may read it when a blog post is published (push; names no person, ARU-166)',
  },
  // ARU-256: a Blog post without a title.
  newBlogPostNoTitle: {
    en: 'New blog post',
    ru: 'Новая запись в блоге',
    note: 'New materials · to everyone who may read it when a blog post without a title is published (push; names no person)',
  },
  newKnowledgeFile: {
    en: 'New file in the knowledge base: {title}',
    ru: 'Новый файл в базе знаний: {title}',
    note: 'New materials · to everyone who may read it when a PDF is added to the knowledge base (push; names no person, ARU-166)',
  },
  // ARU-151: when someone publishes notes on a course meeting (once per note).
  meetingNotesPublished: {
    en: 'New notes on a {course} meeting',
    ru: 'Новые заметки к встрече курса {course}',
    note: 'Meeting notes · to the course (listeners, owner, teacher; not the author) when someone publishes notes on a meeting (push; names no person, ARU-166)',
  },
  // ARU-112 / ARU-133: the photo-deletion warning, in three plural forms (Russian one / few / many; English uses
  // "photo" for 1 and "photos" otherwise). photo-deletion.ts picks the form and fills {count} and {date}.
  photoDeletionOne: {
    en: '{count} homework photo will be deleted on {date}. Open Sham → Homework to download them.',
    ru: '{count} фотография домашнего задания будет удалена {date}. Откройте Sham → Задания, чтобы скачать её.',
    note: 'Photo deletion · to the sender, 30 and 7 days before their photos are deleted (count ends in 1, not 11)',
  },
  photoDeletionFew: {
    en: '{count} homework photos will be deleted on {date}. Open Sham → Homework to download them.',
    ru: '{count} фотографии домашних заданий будут удалены {date}. Откройте Sham → Задания, чтобы скачать их.',
    note: 'Photo deletion · to the sender, 30 and 7 days before their photos are deleted (count ends in 2–4, not 12–14)',
  },
  photoDeletionMany: {
    en: '{count} homework photos will be deleted on {date}. Open Sham → Homework to download them.',
    ru: '{count} фотографий домашних заданий будут удалены {date}. Откройте Sham → Задания, чтобы скачать их.',
    note: 'Photo deletion · to the sender, 30 and 7 days before their photos are deleted (any other count)',
  },
  // ARU-193: the teacher's, owner's or a mentor's manual reminder (at most once every 24 hours per homework).
  homeworkReminder: {
    en: 'Homework reminder: send «{assignment}» for {course}.',
    ru: 'Напоминание: отправьте домашнее задание «{assignment}» по курсу {course}.',
    note: 'Homework reminder · to each listener who hasn\'t sent the homework, when the teacher, the course owner or a mentor taps Remind all who didn\'t send (follows the Homework due soon switch; names no person)',
  },
  // ARU-199: the daily 18:00 homework reminder. One or both lines, "to send" first, joined by a line break
  // (daily-homework.ts picks the form and fills {n}). English has a form for 1 and one for every other count; Russian
  // puts the number after a colon, so one form is right for every count.
  dailyHomeworkToSendOne: {
    en: 'You have {n} homework to send.',
    ru: 'Нужно отправить домашних заданий: {n}.',
    note: 'Daily homework reminder · to a listener at 18:00 their time, when exactly 1 homework of their courses is not sent yet (counts only; names no person)',
  },
  dailyHomeworkToSendOther: {
    en: 'You have {n} homework to send.',
    ru: 'Нужно отправить домашних заданий: {n}.',
    note: 'Daily homework reminder · to a listener at 18:00 their time, for any other number of homework not sent yet',
  },
  dailyHomeworkToCheckOne: {
    en: '{n} homework is waiting for checking.',
    ru: 'Ждут проверки: {n}.',
    note: 'Daily homework reminder · to a mentor or the teacher at 18:00 their time, when exactly 1 homework is waiting to be checked (counts only; names no person)',
  },
  dailyHomeworkToCheckOther: {
    en: '{n} homework are waiting for checking.',
    ru: 'Ждут проверки: {n}.',
    note: 'Daily homework reminder · to a mentor or the teacher at 18:00 their time, for any other number of homework waiting to be checked',
  },
  // ARU-227: Blog comments. Both follow the Comments and likes switch; the post's title only, never a person's name
  // and never the comment's text.
  newComment: {
    en: 'New comment on your post {title}',
    ru: 'Новый комментарий к вашему посту {title}',
    note: 'Comments and likes · to the post\'s author when someone else comments on their Blog post (push; names no person, no comment text)',
  },
  commentLiked: {
    en: 'Your comment on {title} got a like',
    ru: 'Ваш комментарий к посту {title} понравился',
    note: 'Comments and likes · to the comment\'s author when someone likes their comment, once per person and comment (push; names no person)',
  },
  // ARU-256: the same two for a post without a title.
  newCommentNoTitle: {
    en: 'New comment on your post',
    ru: 'Новый комментарий к вашему посту',
    note: 'Comments and likes · to the post\'s author when someone else comments on their Blog post that has no title (push; names no person, no comment text)',
  },
  commentLikedNoTitle: {
    en: 'Your comment on a post got a like',
    ru: 'Ваш комментарий к посту понравился',
    note: 'Comments and likes · to the comment\'s author when someone likes their comment on a post without a title (push; names no person)',
  },
} satisfies Record<string, Entry>;

export type NotificationTextId = keyof typeof NOTIFICATION_TEXTS;

/** ARU-256: a Blog post's title is optional; null, missing or only spaces counts as no title. */
export const hasTitle = (title: string | null | undefined): title is string => !!title && title.trim().length > 0;

/**
 * A text with its {placeholders} filled in one pass, so a value that itself contains "{course}" is shown as typed.
 * Values are plain text.
 */
export function notificationText(lang: NotificationLanguage, id: NotificationTextId, params: Record<string, string> = {}) {
  const template: string = NOTIFICATION_TEXTS[id][lang] || NOTIFICATION_TEXTS[id].en;
  return template.replace(/\{(\w+)\}/g, (all, name: string) => (name in params ? params[name] : all));
}

/** The text in every language, for a message that each recipient gets in their own (AC 4). */
export function notificationTexts(id: NotificationTextId, params: Record<string, string> = {}) {
  return { en: notificationText('en', id, params), ru: notificationText('ru', id, params) };
}

/**
 * AC 1: the language a user's notifications are sent in: the one they chose in Profile, else the phone language the
 * app saved on their account (device_language), else English.
 */
export function recipientLanguage(profile: { language?: unknown; device_language?: unknown } | undefined): NotificationLanguage {
  const pick = (v: unknown) => (v === 'en' || v === 'ru' ? v : null);
  return pick(profile?.language) ?? pick(profile?.device_language) ?? 'en';
}
