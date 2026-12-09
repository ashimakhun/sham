export type Role = 'teacher' | 'mentor' | 'student';

/** ARU-43: only approved accounts can use the app. Missing means approved (before the migration). ARU-180:
 *  deactivated = the account's workspace was deleted; it belongs to no workspace. */
export type AccessStatus = 'pending' | 'approved' | 'rejected' | 'deactivated';

export type User = {
  id: string;
  name: string;
  role: Role;
  accessStatus?: AccessStatus;
  /** ARU-65: a mentor whom the teacher made an accountant. */
  isAccountant?: boolean;
  /** ARU-108: the language chosen in Profile; undefined = never chose (follow the phone). */
  language?: 'en' | 'ru';
};

/** ARU-65: a paid course and its monthly payment period (days 1-28, start <= end; the deadline is endDay). */
export type CourseBilling = {
  courseId: string;
  startDay: number;
  endDay: number;
  /** Null when the accountant who selected it deleted their account (ARU-75). */
  selectedById: string | null;
  selectedAt: string;
  /** ARU-232: the accountant who handles the course; null when nobody does («без бухгалтера»). Missing (before
   *  0092 there is no column): the accountant who selected it. */
  accountantId?: string | null;
};

/** ARU-66: a listener marked Paid for a month (`month` is the first day, YYYY-MM-01). Accountants and the teacher. */
export type CoursePayment = {
  courseId: string;
  userId: string;
  month: string;
  /** Null when the person who marked it deleted their account (ARU-75). */
  markedById: string | null;
  markedAt: string;
};

/** ARU-66: a listener who doesn't pay for a course until cleared. Accountants and the teacher. */
export type PaymentExemption = {
  courseId: string;
  userId: string;
};

/** ARU-99: a listener's payment request for one paid course and month (YYYY-MM-01), with one proof. */
export type PaymentRequest = {
  id: string;
  courseId: string;
  userId: string;
  month: string;
  /** Path in the private "payment-proofs" bucket: "<user id>/<file id>.<jpg|pdf>". */
  proofPath: string;
  proofType: 'image' | 'pdf';
  sentAt: string;
};

/** ARU-99: a proof picked on the Pay screen, before it is sent. */
export type PickedProof = {
  uri: string;
  kind: 'image' | 'pdf';
  name?: string | null;
  mimeType?: string | null;
  size?: number | null;
};

/**
 * ARU-66: one of the signed-in listener's own due courses (from my_payment_dues). `deadline` is YYYY-MM-DD, this
 * month's last payment day. ARU-148: `overdue` is true once that day has passed in the same month (still unpaid).
 */
export type PaymentDue = {
  courseId: string;
  deadline: string;
  overdue?: boolean;
};

/** A new account waiting for the teacher, or one the teacher declined (ARU-43). Teacher only. */
export type AccessRequest = {
  id: string;
  name: string;
  /** ARU-164: the account's username, or '' for an older account without one. Never an email. */
  username: string;
  createdAt: string;
  status: Exclude<AccessStatus, 'approved'>;
};

/** ARU-146: at sign-up the user creates a workspace (and becomes its teacher) or joins one with its invite code. */
export type WorkspaceChoice = { kind: 'create'; name: string } | { kind: 'join'; code: string };

/** ARU-169: a teacher's one-time reset code for a student or mentor: shown once. `expiresAt` is ISO, server time. */
export type ResetCode = { code: string; expiresAt: string };

/** ARU-146: the teacher's own workspace and its invite code (Manage roles). */
export type WorkspaceInvite = { name: string; code: string };

export type HomeworkStatus = 'submitted' | 'checked';

/** ARU-191: one photo of a homework: its path in the "homework" bucket and a short-lived signed URL (none when the
 *  file is gone or the link couldn't be made). */
export type HomeworkPhoto = { path: string; url?: string };
/** ARU-192: a homework's one PDF (instead of photos): `<sender>/<homework id>/file.pdf` in the "homework-files" bucket.
 *  `name` is the original file name, `size` the stored size in bytes; `url` is a signed link (none: the file is gone). */
export type HomeworkPdf = { path: string; name: string; size: number; url?: string };

export type Homework = {
  id: string;
  /** Who submitted it: a listener of the course (student or mentor). */
  studentId: string;
  /** Course the homework was submitted for; undefined for homework created before courses existed. */
  courseId?: string;
  title: string;
  description: string;
  /** ARU-191: the homework's photos (up to 10), in the order picked. Read with homeworkPhotos() (src/lib/photo.ts),
   *  which also covers a homework given only photoPath / photoUrl. */
  photos?: HomeworkPhoto[];
  /** Path in the "homework" storage bucket of the first photo (ARU-191: kept for code that shows one photo). */
  photoPath?: string;
  /** Short-lived signed URL for displaying the first photo. */
  photoUrl?: string;
  /** When the daily job removed the photo, 6 months after checking (ARU-112); photoPath is then empty. */
  photoRemovedAt?: string;
  /** ARU-203: how many photos the daily job removed (0081); undefined before that migration runs. */
  photosRemovedCount?: number;
  /** ARU-192: the homework's PDF (a homework has photos or one PDF), until the daily job removes it. */
  pdf?: HomeworkPdf;
  /** ARU-192: when the daily job removed the PDF (0084). */
  pdfRemovedAt?: string;
  status: HomeworkStatus;
  createdAt: string;
  checkedById?: string;
  checkedAt?: string;
  mentorComment?: string;
  /** The assignment it was sent for (ARU-32); undefined for homework sent before assignments existed. */
  assignmentId?: string;
};

/** ARU-130: how many current listeners sent homework for an assignment, out of all current listeners. Counts only. */
export type AssignmentSentCount = { sent: number; listeners: number };

/** Homework assigned to a completed meeting (ARU-32): at most one per meeting, for every listener of the course. */
export type HomeworkAssignment = {
  id: string;
  meetingId: string;
  courseId: string;
  title: string;
  description: string;
  /** ISO timestamp; undefined = no deadline. Late homework is still accepted. */
  dueAt?: string;
  /** Null when the creator deleted their account (ARU-75). */
  createdById: string | null;
  createdAt: string;
};

export type Material = {
  id: string;
  teacherId: string;
  /** ARU-256: optional; a post without a title has none (null in the database). */
  title?: string;
  body: string;
  link?: string;
  createdAt: string;
};

/** A Knowledge base PDF (ARU-30). */
export type MaterialFile = {
  id: string;
  authorId: string;
  name: string;
  description: string;
  courseId?: string;
  /** Only people in the linked course (its owner and listeners), the author and the teacher see it (ARU-42). */
  courseOnly?: boolean;
  storagePath: string;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
};

export type Course = {
  id: string;
  title: string;
  description: string;
  /** The course's current owner (ARU-9): always a teacher or mentor; the creator unless reassigned. DB: created_by. */
  createdById: string;
  createdAt: string;
  /** Hidden course (ARU-40): only its owner, its listeners and the teacher can see it. DB: hidden. */
  hidden?: boolean;
  /** ARU-63: the course's discipline, if any. An id the viewer can't resolve is a discipline hidden from them. */
  disciplineId?: string;
  /** ARU-197: when the owner or the teacher marked the course Completed; undefined = active. DB: completed_at. */
  completedAt?: string;
  /** ARU-197: who completed it; undefined when active, or when that account was deleted. DB: completed_by. */
  completedById?: string;
  /** ARU-268: the usual meeting time as free text ("Mon and Wed, 19:00"); undefined = none. Information only. */
  usualSchedule?: string;
};

/** ARU-63: a group of courses, created by the teacher. Hidden ones are visible only to the teacher. */
export type Discipline = {
  id: string;
  name: string;
  hidden: boolean;
  /** ARU-196: the notes Markdown subset, written by the teacher; '' or undefined (before 0087 runs) is "none". */
  description?: string;
  /** Null when the creator deleted their account (ARU-75). */
  createdById: string | null;
  createdAt: string;
};

/** A listener of a course (students and mentors; never the course owner or the teacher). */
/** ARU-223: a mentor listener the course's owner (or the teacher) picked to check the course's homework. */
export type HomeworkChecker = {
  courseId: string;
  userId: string;
};

export type CourseMember = {
  courseId: string;
  userId: string;
  /** Null when the person who added the listener deleted their account (ARU-75). */
  addedById: string | null;
  addedAt: string;
};

/** A message in a course's group chat (ARU-8). */
/** A message in any chat: the course chat (ARU-8) or the general chat (ARU-61). */
export type ChatMessage = {
  id: string;
  /** Null when the author deleted their account (ARU-75): shown as "Deleted account". */
  authorId: string | null;
  body: string;
  createdAt: string;
};

export type CourseMessage = ChatMessage & { courseId: string };

/** ARU-61: a message in the general chat for every approved user. */
export type GeneralMessage = ChatMessage;

export type MeetingStatus = 'scheduled' | 'completed' | 'canceled';

/** A course meeting (ARU-10): a date and start time, no end time. */
export type Meeting = {
  id: string;
  courseId: string;
  /** ISO timestamp with time zone; shown in the viewer's time zone. */
  startsAt: string;
  topic: string;
  /** Free text: a link (http/https opens in the browser) or a place. */
  location?: string;
  status: MeetingStatus;
  /** Null when the creator deleted their account (ARU-75). */
  createdById: string | null;
  createdAt: string;
  statusChangedById?: string;
  statusChangedAt?: string;
  /** Set when the start time was changed at least once (ARU-15). */
  rescheduledAt?: string;
  /** ARU-60: a Completed meeting's homework was marked checked (moves it to MEETING HISTORY); undefined = not yet. */
  homeworkCheckedAt?: string;
  homeworkCheckedById?: string;
};

/** ARU-125: a listener's own signed notes on a Completed meeting, one per listener and meeting, read by everyone who
 *  reads the meeting's notes. */
export type MeetingListenerNote = {
  id: string;
  meetingId: string;
  courseId: string;
  /** Null when the author deleted their account (ARU-75): "Deleted account". */
  authorId: string | null;
  /** Markdown subset (src/lib/markdown.ts), stored trimmed. */
  body: string;
  createdAt: string;
  /** Later than createdAt once the text was changed: "Edited <date and time>". */
  updatedAt: string;
  /** ARU-143: published to the course's listeners, its owner and the teacher; false = only the author sees it. */
  isPublic: boolean;
};

/** A listener's self-reported attendance of a Completed meeting (ARU-33). */
export type MeetingAttendance = {
  meetingId: string;
  userId: string;
  markedAt: string;
  /** ARU-235: the answer; false = "didn't attend". Missing (before 0094 there is no column): attended. */
  attended?: boolean;
};

/** A like on a Blog post (ARU-52): one per user and post. */
export type MaterialLike = { materialId: string; userId: string; createdAt: string };
/** A comment on a Blog post (ARU-226). */
export type MaterialComment = {
  id: string;
  materialId: string;
  /** Null when the author deleted their account. */
  authorId: string | null;
  /** Markdown, as Blog posts and meeting notes. */
  body: string;
  createdAt: string;
  /** Equals createdAt until the first edit. */
  updatedAt: string;
};
/** A like on a Blog comment (ARU-227): one per user and comment, never on one's own comment. */
export type MaterialCommentLike = { commentId: string; userId: string; createdAt: string };
/** A listener's rating and review of a started course (ARU-53): one per listener and course. */
export type CourseFeedback = {
  id: string;
  courseId: string;
  userId: string;
  /** 1–5 stars. */
  rating: number;
  body: string;
  createdAt: string;
  /** Equals createdAt until the first edit. */
  updatedAt: string;
};

/** ARU-158: what can be reported (content_reports.content_kind). */
export type ContentKind =
  | 'course_message'
  | 'general_message'
  | 'meeting_note'
  | 'blog_post'
  | 'pdf'
  | 'review'
  /** ARU-226: a comment on a Blog post. */
  | 'blog_comment';
export type ReportReason = 'offensive' | 'spam' | 'harassment' | 'other';
export type ReportStatus = 'open' | 'removed' | 'dismissed';

/** ARU-158: a user's report about one piece of content, with the content as it was when reported. Teacher only. */
export type ContentReport = {
  id: string;
  /** Null when the reporter deleted their account. */
  reporterId: string | null;
  kind: ContentKind;
  contentId: string;
  /** Null when the author deleted their account. */
  authorId: string | null;
  /** A Blog post's title or a PDF's name. */
  title?: string;
  /** The text, a PDF's description or a review's text. */
  text: string;
  /** A review's stars. */
  rating?: number;
  courseId?: string;
  courseTitle?: string;
  meetingAt?: string;
  reason: ReportReason;
  comment?: string;
  status: ReportStatus;
  createdAt: string;
  resolvedById: string | null;
  resolvedAt?: string;
};

/** `id` is generated by the screen once, so retrying after a network error never saves twice. */
/** ARU-32: homework is always sent for an assignment of the course. */
export type NewHomework = {
  id: string;
  courseId: string;
  assignmentId: string;
  title: string;
  description: string;
  /** ARU-191: the prepared photos (up to 10), in order. */
  photoUris?: string[];
  /** One photo (before ARU-191); used when photoUris is not given. */
  photoUri?: string;
  /** ARU-192: one picked PDF instead of photos (never both). */
  pdf?: PickedFile;
};
export type NewAssignment = {
  id: string;
  meetingId: string;
  courseId: string;
  title: string;
  description: string;
  dueAt?: string;
};
export type NewCourse = { id: string; title: string; description: string; hidden?: boolean; disciplineId?: string };
export type NewMaterial = Pick<Material, 'title' | 'body' | 'link'>;
/** `past` (ARU-264): the meeting already happened; it is saved as Completed and goes straight to Meeting history. */
export type NewMeeting = { id: string; courseId: string; startsAt: string; location: string; past?: boolean };
/** `startsAt` is sent back exactly as loaded when the time wasn't changed, so it doesn't count as a reschedule. */
/** `topic` is the stored one, sent back unchanged: there is no Topic field (ARU-129). */
export type MeetingEdit = { startsAt: string; topic: string; location: string };
/** A PDF picked on the device, before upload (ARU-30). `size` and `mimeType` may be missing on some platforms. */
export type PickedFile = { uri: string; name: string; size?: number; mimeType?: string };
/** `id` is generated once per upload screen, so a retry finds the file and row it already saved. */
export type NewMaterialFile = {
  id: string;
  file: PickedFile;
  name: string;
  description: string;
  courseId?: string;
  courseOnly?: boolean;
};
export type MaterialFileEdit = { name: string; description: string; courseId?: string; courseOnly?: boolean };

/** Notification kinds (ARU-48, then ARU-84 new_account, ARU-89 homework_submitted, ARU-87 general_chat, ARU-102
 * new_material, ARU-112 photo_deletion, ARU-151 meeting_notes); each one has its own on/off switch on the
 * Notifications page (ARU-166). */
export type NotificationKind =
  | 'meeting_started'
  | 'new_homework'
  | 'homework_reviewed'
  | 'chat_message'
  | 'new_account'
  | 'homework_submitted'
  | 'general_chat'
  | 'new_material'
  | 'photo_deletion'
  | 'meeting_notes'
  // ARU-170: Homework due soon, a reminder the phone schedules itself (no push counterpart).
  | 'homework_due'
  // ARU-199: the daily 18:00 push with the homework still to send and waiting to be checked.
  | 'daily_homework'
  // ARU-227: a new comment on my Blog post and a like on my comment (one switch, Comments and likes).
  | 'comments';
