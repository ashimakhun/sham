import type { Session } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { periodProblem } from './billing';
import { COURSE_SAVE_FAILED } from './courseCompletion';
import { ACCOUNT_DELETED, DELETE_FAILED, DELETE_OFFLINE, WORKSPACE_DELETE_FAILED, WORKSPACE_DELETED } from './deleteAccount';
import { FEEDBACK_MAX } from './feedback';
import { FILE_NAME_MAX, fileFieldsError, isAllowedPdf, PDF_MAX_BYTES, PDF_RULE } from './files';
import { dbErrorMessage, type Language, phoneLanguage, translate } from '@/i18n';
import { phoneTimeZone } from './timeZone';

import { PHOTO_TOO_LARGE } from './compressPhoto';
import { MAX_HOMEWORK_PHOTOS } from './photo';
import { newId } from './id';
import { syncPushRegistration, unregisterThisPhone, type PushRpc } from './push';
import { cancelAllReminders, syncReminders } from './reminderScheduler';
import { remindersFor } from './reminders';
import { PHOTOS_ZIP_ERROR } from './photoRetention';
import { isAllowedProof, PROOF_MAX_BYTES, PROOF_RULE, proofFormat } from './paymentProof';
import { NOTES_MAX } from './markdown';
import {
  authErrorMessage,
  GENERIC_ERROR,
  isInvalidCredentials,
  NETWORK_ERROR,
  RATE_LIMITED,
  SAME_PASSWORD,
  signInErrorMessage,
  signUpErrorMessage,
  USERNAME_TAKEN,
  weakPasswordMessage,
  WRONG_CURRENT_PASSWORD,
} from './password';
import { PASSWORD_CHANGED_SIGNED_OUT, RECOVERY_LOCKED, RecoveryCodeReplaced, RECOVERY_WRONG } from './recovery';
import { LANGUAGE_SAVE_FAILED, nameProblem } from './profileName';
import { supabase } from './supabase';
import { normalizeUsername, signInAddress, usernameAddress } from './username';
import { LEGAL_VERSION, needsLegalAgreement } from './legal';
import type {
  AccessRequest,
  ResetCode,
  AssignmentSentCount,
  ContentKind,
  ContentReport,
  ReportReason,
  WorkspaceChoice,
  WorkspaceInvite,
  Course,
  CourseMember,
  CourseBilling,
  HomeworkChecker,
  CourseMessage,
  CoursePayment,
  PaymentDue,
  PaymentExemption,
  PaymentRequest,
  PickedProof,
  Discipline,
  GeneralMessage,
  Homework,
  HomeworkAssignment,
  Material,
  MaterialFile,
  MaterialFileEdit,
  Meeting,
  MaterialComment,
  MaterialCommentLike,
  MaterialLike,
  CourseFeedback,
  MeetingAttendance,
  MeetingEdit,
  MeetingListenerNote,
  MeetingStatus,
  NewCourse,
  NewAssignment,
  NewHomework,
  PickedFile,
  NewMaterial,
  NewMaterialFile,
  NewMeeting,
  NotificationKind,
  User,
} from './types';

// All data access goes through this context. Row-level security in Supabase
// (supabase/migrations) decides what each role can read and change; the role
// checks here only keep the UI honest.

export type Store = {
  ready: boolean;
  session: Session | null;
  currentUser: User | null;
  users: User[];
  materials: Material[];
  /** Knowledge base PDFs (ARU-30), newest first: everyone signed in sees all. */
  materialFiles: MaterialFile[];
  /** All courses, newest first. */
  courses: Course[];
  /** Listeners the current user may see: all for teachers and mentors, own courses' for students. */
  courseMembers: CourseMember[];
  /** ARU-223: homework checkers of the courses the user takes part in (owner or listener), every course's for the
   *  teacher (RLS). Empty before 0088 runs. */
  homeworkCheckers: HomeworkChecker[];
  /** Homework the current user is allowed to see, newest first. */
  visibleHomework: Homework[];
  /** Course meetings the current user may see (ARU-10): all for teachers and mentors, own courses' for students. */
  meetings: Meeting[];
  /** Homework assignments (ARU-32) the current user may see: all for teachers and mentors, own courses' for students. */
  assignments: HomeworkAssignment[];
  /** Attendance marks (ARU-33): own marks for students, all for mentors and the teacher. */
  attendance: MeetingAttendance[];
  /** ARU-125: listeners' own notes on completed meetings the user can see, oldest first. */
  meetingListenerNotes: MeetingListenerNote[];
  /**
   * ARU-130: per homework assignment, how many current listeners sent homework and how many listeners there are.
   * Counts only. An assignment missing here (the request failed, or 0056 hasn't run) shows no line.
   */
  assignmentSentCounts: Record<string, AssignmentSentCount>;
  /** Likes on Blog posts (ARU-52), newest first: every approved user sees all. */
  materialLikes: MaterialLike[];
  /** ARU-226: comments on Blog posts, oldest first, without those by people I've blocked. Not live: reloaded with
   *  everything else, and by refreshMaterialComments() when a post opens. */
  materialComments: MaterialComment[];
  /** ARU-227: likes on Blog comments, newest first. Not live: loaded and reloaded with the comments. */
  materialCommentLikes: MaterialCommentLike[];
  /** ARU-227 AC 2: likes someone else's comment as the current user. Liking again is a no-op. */
  likeComment: (commentId: string) => Promise<void>;
  /** ARU-227 AC 2: removes the current user's like. Removing a like that is already gone is a no-op. */
  unlikeComment: (commentId: string) => Promise<void>;
  /** ARU-226 AC 2: adds my comment to a Blog post. The database trims it and refuses blank, too long or listed words. */
  addMaterialComment: (materialId: string, body: string) => Promise<void>;
  /** ARU-226 AC 4: changes the text of my own comment. A comment deleted meanwhile is an error; the list is reloaded. */
  updateMaterialComment: (id: string, body: string) => Promise<void>;
  /** ARU-226 AC 5 / 6: deletes a comment (its author, the post's author or the teacher). Already gone is fine. */
  deleteMaterialComment: (id: string) => Promise<void>;
  /** ARU-226: refetches the comments only (the post page, on focus). Keeps what is loaded if it fails. */
  refreshMaterialComments: () => Promise<void>;
  /** Course feedback (ARU-53), newest first: every approved user sees it for the courses they can see. */
  courseFeedback: CourseFeedback[];
  /** ARU-63: disciplines the user can see, A-Z (hidden ones only for the teacher). */
  disciplines: Discipline[];
  /** A discipline the user can see, or undefined (unknown, or hidden from them). */
  getDiscipline: (id: string | undefined) => Discipline | undefined;
  /** Teacher only (ARU-63). The name is trimmed; a name that already exists (any case) is refused. */
  addDiscipline: (input: { id: string; name: string; hidden: boolean; description?: string }) => Promise<void>;
  /** Teacher only (ARU-196): changes a discipline's description (saved trimmed; '' clears it). Offline:
   *  NETWORK_ERROR, nothing changes. */
  setDisciplineDescription: (id: string, description: string) => Promise<void>;
  /** Teacher only (ARU-63): hide or unhide a discipline. */
  setDisciplineHidden: (id: string, hidden: boolean) => Promise<void>;
  /** The course's current owner (ARU-63): set, change or clear (null) its discipline. */
  setCourseDiscipline: (courseId: string, disciplineId: string | null) => Promise<void>;
  /** ARU-182: the course owner, or the teacher on any course, changes its description (saved trimmed; '' clears it).
   *  Offline: NETWORK_ERROR, nothing changes. */
  setCourseDescription: (courseId: string, description: string) => Promise<void>;
  /** ARU-260: the course owner, or the teacher on any course, renames it (saved trimmed; a name is required).
   *  Offline: NETWORK_ERROR, nothing changes. */
  setCourseTitle: (courseId: string, title: string) => Promise<void>;
  /** ARU-268: the course's usual schedule (free text, at most 100 characters); '' removes it. */
  setCourseSchedule: (courseId: string, schedule: string) => Promise<void>;
  /** ARU-197: the course owner, or the teacher on any course, marks it Completed; its Scheduled meetings are canceled
   *  in the same step. Completing a completed course changes nothing. Offline: COURSE_SAVE_FAILED, nothing changes. */
  completeCourse: (courseId: string) => Promise<void>;
  /** ARU-197: the same people make a completed course active again; the canceled meetings stay canceled. */
  reopenCourse: (courseId: string) => Promise<void>;
  loading: boolean;
  /** True once data has been fetched (successfully or not) for the signed-in user. */
  dataLoaded: boolean;
  refresh: () => Promise<void>;
  /** ARU-198 AC 9: reloads the data once without the spinner, or waits for the load already running. Never throws. */
  reloadOnce: () => Promise<void>;
  getUser: (id: string | undefined) => User | undefined;
  getCourse: (id: string | undefined) => Course | undefined;
  /** ARU-168: the signed-in account's own username (usernames row), null for an older account without one, undefined
   *  while unknown (not loaded yet, or the request failed with nothing known before). */
  myUsername: string | null | undefined;
  /** ARU-168 AC 1: an older account (no usernames row) must choose a username before anything else. */
  needsUsername: boolean;
  /** ARU-168 AC 3: saves the username and display name and moves the account over (choose_username()), then refreshes
   *  the session (so its address is the internal one) and reloads. "Already set" (another device) just reloads. */
  chooseUsername: (username: string, displayName: string) => Promise<void>;
  /** ARU-164: a username (or an older account's email, AC 8) and the password. */
  signIn: (username: string, password: string) => Promise<void>;
  /** ARU-146: creates the account and, in the same step, the workspace (its teacher) or the request to join one (by
   *  invite code). Both travel in the sign-up's user data, so they also work with email confirmation on. */
  signUp: (
    displayName: string,
    username: string,
    password: string,
    workspace: WorkspaceChoice,
    /** ARU-189 AC 5 / AC 7: the language picked on the form, saved with the account; left out when not touched. */
    language?: Language,
  ) => Promise<void>;
  /** ARU-181: a deactivated account joins another workspace by invite code (rejoin_workspace(), as a waiting student)
   *  or creates its own (create_my_workspace(), as its teacher), then reloads so the gate shows the new status. Already
   *  in a workspace (another device, a retry after a lost response, AC 10): reloads, then throws that error. */
  rejoinWorkspace: (workspace: WorkspaceChoice) => Promise<void>;
  /** ARU-146: the teacher's workspace name and invite code; null for anyone else (the database returns no row). */
  getWorkspaceInvite: () => Promise<WorkspaceInvite | null>;
  signOut: () => Promise<void>;
  /** ARU-75: deletes the signed-in user's own account through the delete-account Edge Function, after checking the
   *  password there. On success this device is signed out and the sign-in screen shows `accountNotice`. On failure
   *  the error is thrown and the user stays signed in (unless the account turns out to be gone already). */
  deleteAccount: (password: string) => Promise<void>;
  /** ARU-180: the teacher deletes their account and the whole workspace (the same Edge Function, with the typed
   *  workspace name). On success this device is signed out and the sign-in screen says "Your account and workspace
   *  were deleted". On failure the error is thrown and the teacher stays signed in (unless already gone). */
  deleteWorkspace: (workspaceName: string, password: string) => Promise<void>;
  /** ARU-180 AC 2: the teacher's workspace name and the number of other accounts; null for anyone else. */
  getWorkspaceDeletionSummary: () => Promise<{ name: string; otherAccounts: number } | null>;
  /** ARU-75: a message for the sign-in screen ("Your account was deleted"), or null. Cleared by the next sign-in. */
  accountNotice: string | null;
  /** ARU-76: the signed-in user changes their own password. The current password is checked first by signing in
   *  again (same user, so no reload); a wrong one throws WRONG_CURRENT_PASSWORD and nothing changes. */
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  /** ARU-165 AC 1: an account with a username but no saved recovery code sees Save your recovery code before anything
   *  else (after Choose a username). False while unknown (not loaded, or the request failed). */
  needsRecoveryCode: boolean;
  /** ARU-159 AC 8 / AC 10: the own latest agreement to the Privacy Policy and Terms of Use is older than LEGAL_VERSION,
   *  or missing. False while unknown (not loaded, or the request failed: offline never blocks). */
  needsLegalAgreement: boolean;
  /** ARU-159 AC 9: saves the own agreement to LEGAL_VERSION (agree_to_terms(), server time). Offline: NETWORK_ERROR,
   *  nothing changes. */
  agreeToTerms: () => Promise<void>;
  /** ARU-165 AC 1 / AC 4: the code to show on Save your recovery code: the one already made in this app session
   *  (kept in memory only), else a new one from the server (make_recovery_code: any unsaved code stops working). */
  getRecoveryCode: () => Promise<string>;
  /** ARU-165 AC 3 / AC 7: marks the code shown saved. Offline: NETWORK_ERROR, nothing changes. When it isn't the
   *  current code any more (another device), a fresh code is made and RecoveryCodeReplaced is thrown with it. */
  saveRecoveryCode: (code: string) => Promise<void>;
  /** ARU-165 AC 5–7: checks the password on the server (new-recovery-code Edge Function) and returns the new code
   *  (unsaved until saveRecoveryCode). A wrong password throws WRONG_CURRENT_PASSWORD and changes nothing. */
  makeNewRecoveryCode: (password: string) => Promise<string>;
  /** ARU-165 AC 8–12: Forgot password (signed out) through the recover-password Edge Function, then signs in with the
   *  username and the new password. Throws RECOVERY_WRONG, RECOVERY_LOCKED, the weak-password, network or generic
   *  message; then nothing has changed. */
  recoverPassword: (username: string, code: string, newPassword: string) => Promise<void>;
  /** Approved users change their own name (ARU-55): trimmed, not blank, at most NAME_MAX characters. The database
   *  allows only the own row and refuses blank names; the store's profiles are updated right after the save. */
  updateMyName: (name: string) => Promise<void>;
  /** ARU-108 AC 3 / AC 4 / AC 10: saves the language on the signed-in user's own profile; shown at once on success.
   *  Throws LANGUAGE_SAVE_FAILED (and changes nothing) when the save fails. */
  setLanguage: (language: 'en' | 'ru') => Promise<void>;
  /** A listener sends homework for an assignment of their course (ARU-32): one per assignment. */
  addHomework: (input: NewHomework) => Promise<void>;
  /** Course owner or teacher, Completed meetings only, one per meeting (ARU-32). `id` makes a retry safe. */
  addAssignment: (input: NewAssignment) => Promise<void>;
  checkHomework: (id: string, comment: string) => Promise<void>;
  /** A fresh signed URL for a homework photo (ARU-18). Storage policies allow it only for users who can read
   *  that homework. With `download`, the file is served as an attachment under that file name. */
  getPhotoUrl: (path: string, options?: { expiresIn?: number; download?: string }) => Promise<string>;
  /** ARU-192 AC 6: a fresh 60-second link to a homework PDF ("homework-files" bucket), as materials PDFs open. */
  getHomeworkPdfUrl: (path: string) => Promise<string>;
  addMaterial: (input: NewMaterial) => Promise<void>;
  /** Teachers and mentors only (also enforced by RLS). */
  addCourse: (input: NewCourse) => Promise<void>;
  /** The course's current owner or the teacher (ARU-9, ARU-223 AC 8). Makes `userId` (a teacher or mentor, not a
   *  listener) the course owner. */
  changeCourseOwner: (courseId: string, userId: string) => Promise<void>;
  /** Teachers and mentors only. Adds all users in one insert: all of them or none. */
  addListeners: (courseId: string, userIds: string[]) => Promise<void>;
  /** The course's owner or the teacher (ARU-223 AC 9). How many homework items removing this listener would delete. */
  countListenerHomework: (courseId: string, userId: string) => Promise<number>;
  /** The course's owner or the teacher (ARU-223 AC 9). Deletes the listener's homework for the course (and photos),
   *  then the membership. */
  removeListener: (courseId: string, userId: string) => Promise<void>;
  /** ARU-223 AC 1: the course's owner or the teacher makes a mentor listener a checker of the course's homework, or
   *  stops it. Safe to retry. */
  setHomeworkChecker: (courseId: string, userId: string, checks: boolean) => Promise<void>;
  /** Teacher only (ARU-85): deletes the course with everything in it. Homework photos first (checked that Storage
   *  really removed them), then the course and its rows in one transaction. A course that is already gone counts as
   *  deleted, so a retry finishes a half-done delete. Doesn't wait for the refetch, so the caller can navigate away
   *  before the course screen turns into "Course not found". */
  deleteCourse: (courseId: string) => Promise<void>;
  /** Teacher only (ARU-83): deletes the discipline and every course in it (hidden ones too), each with everything in
   *  it, the same way as deleteCourse(). Already gone counts as deleted. Doesn't wait for the refetch. */
  deleteDiscipline: (disciplineId: string) => Promise<void>;
  deleteMaterial: (id: string) => Promise<void>;
  /** Teachers and mentors (ARU-30): uploads the PDF, then saves the item. A retry with the same `id` reuses both.
   *  When `isCancelled()` is true after the upload (the user left the screen), nothing is saved and the file is
   *  removed again. */
  addMaterialFile: (input: NewMaterialFile, options?: { isCancelled?: () => boolean }) => Promise<void>;
  /** The author only, while a teacher or mentor: name, description and course. */
  updateMaterialFile: (id: string, input: MaterialFileEdit) => Promise<void>;
  /** The author (while a teacher or mentor), or the teacher on any PDF (ARU-86): removes the PDF first, then the item,
   *  so tapping Delete again finishes a half-done delete. */
  deleteMaterialFile: (id: string) => Promise<void>;
  /** A signed link to a Knowledge base PDF, valid for 60 seconds; created when the user taps Open PDF. */
  getMaterialFileUrl: (storagePath: string) => Promise<string>;
  /** Course owner or teacher (also enforced by RLS). `id` is generated once per form, so a retry saves once. */
  addMeeting: (input: NewMeeting) => Promise<void>;
  /** Course owner or teacher: Scheduled -> completed (after the start) or canceled. Final; a retry is a no-op. */
  setMeetingStatus: (id: string, status: Exclude<MeetingStatus, 'scheduled'>) => Promise<void>;
  /** Course owner or teacher, Scheduled meetings only (ARU-15). A changed start must be in the future. */
  updateMeeting: (id: string, input: MeetingEdit) => Promise<void>;
  /** ARU-265: course owner or teacher deletes a meeting (any status) with its attendance, notes and homework
   *  assignment. Refused when listeners have sent homework for it. Already gone counts as done. */
  deleteMeeting: (id: string) => Promise<void>;
  /** ARU-125 / ARU-142: a current listener, the course's owner or the teacher adds their own notes to a Completed
   *  meeting, or changes them (one entry per meeting). The text is trimmed; blank or over 10,000 characters is
   *  refused. */
  saveMyMeetingNotes: (meetingId: string, body: string, isPublic: boolean) => Promise<void>;
  /** ARU-143 AC 10: refetches the meeting notes this user can read and replaces the list (realtime doesn't tell a
   *  client that a note it could read became private). Called when the Notes screen or the course opens. */
  refreshMeetingNotes: () => Promise<void>;
  /** ARU-125: deletes listener notes: the author's own, or any on the course for its current owner and the teacher.
   *  Already deleted is fine. */
  deleteMeetingListenerNotes: (id: string) => Promise<void>;
  /** ARU-60: the teacher or a non-listener mentor marks a Completed meeting's homework checked (or undoes it). Marking
   *  a checked meeting or undoing an unchecked one is a no-op, so a retry is safe. */
  setMeetingHomeworkChecked: (id: string, checked: boolean) => Promise<void>;
  /** A listener marks their own attendance of a Completed meeting (ARU-33). Marking again is a no-op. */
  markAttendance: (meetingId: string) => Promise<void>;
  /** A listener removes their own attendance mark (ARU-33). */
  unmarkAttendance: (meetingId: string) => Promise<void>;
  /** ARU-235: a listener answers "attended" (true) or "didn't attend" (false) for a started meeting. */
  setAttendance: (meetingId: string, attended: boolean) => Promise<void>;
  /** Likes a Blog post as the current user (ARU-52). Liking again is a no-op. */
  likeMaterial: (materialId: string) => Promise<void>;
  /** Removes the current user's like (ARU-52). Removing a like that is already gone is a no-op. */
  unlikeMaterial: (materialId: string) => Promise<void>;
  /** A listener adds (no `id`) or edits (`id`) their feedback on a started course (ARU-53). Text is trimmed. */
  saveFeedback: (input: { id?: string; courseId: string; rating: number; body: string }) => Promise<void>;
  /** The author deletes their own feedback (ARU-53). Already gone counts as done. */
  deleteFeedback: (id: string) => Promise<void>;
  /** Course chat (ARU-8): a page of messages, newest first, older than `before` when given. */
  loadMessages: (courseId: string, before?: CourseMessage) => Promise<{ messages: CourseMessage[]; hasMore: boolean }>;
  /** Posts as the current user. `id` is generated once per message so a retry cannot post twice. */
  sendMessage: (input: { id: string; courseId: string; body: string }) => Promise<void>;
  /** Live inserts for one course's chat (its own channel, not the global refetch). Returns an unsubscribe. */
  subscribeToMessages: (
    courseId: string,
    onMessage: (m: CourseMessage) => void,
    onDelete?: (id: string) => void,
  ) => () => void;
  /** General chat (ARU-61), for every approved user: a page of messages, newest first, older than `before`. */
  loadGeneralMessages: (before?: GeneralMessage) => Promise<{ messages: GeneralMessage[]; hasMore: boolean }>;
  /** Posts to the general chat as the current user; `id` is kept across retries so a retry cannot post twice. */
  sendGeneralMessage: (input: { id: string; body: string }) => Promise<void>;
  /** Live inserts in the general chat, on its own channel (not the store's refetch or ARU-31 counters). */
  subscribeToGeneralMessages: (onMessage: (m: GeneralMessage) => void, onDelete?: (id: string) => void) => () => void;
  /** Teacher only (ARU-43): accounts waiting for approval and declined ones, oldest first. Empty for others. */
  accessRequests: AccessRequest[];
  /** Teacher only (ARU-169 AC 1): user id → username of the accepted accounts in the workspace (workspace_usernames).
   *  An account without a username has no entry. Empty for others. */
  memberUsernames: Record<string, string>;
  /** Teacher only (ARU-169 AC 3–5): a new one-time reset code for an accepted student or mentor (make_reset_code).
   *  Any earlier code for them stops working. The plain code is returned once; `expiresAt` is server time (ISO). */
  makeResetCode: (userId: string) => Promise<ResetCode>;
  /** Teacher only (ARU-43): accept (approved) or decline (rejected) an account, then refetch. A retry is a no-op. */
  setAccessStatus: (userId: string, status: 'approved' | 'rejected') => Promise<void>;
  /** Teacher only (ARU-13): switches a user between student and mentor via set_user_role(), then refetches. */
  setUserRole: (userId: string, role: 'student' | 'mentor') => Promise<void>;
  /** ARU-166: the signed-in user's notification switches (saved on the account): undefined until loaded. An account
   *  that never set one has no row, which reads as every switch on (AC 8). */
  notificationSettings: Record<NotificationKind, boolean> | undefined;
  /** ARU-166: refetches the switches (the Notifications page calls it on focus). An error keeps what was loaded. */
  loadNotificationSettings: () => Promise<void>;
  /** ARU-166: turns one notification kind on or off for the account (set_notification). Throws when saving fails. */
  setNotification: (kind: NotificationKind, enabled: boolean) => Promise<void>;
  /** ARU-166: registers this phone for push (or removes its registration when notifications are off). Never throws. */
  syncPushDevice: () => Promise<void>;
  /** ARU-107 AC 2: the app-wide deletion start date (YYYY-MM-DD, UTC), or null until ARU-112's daily job first runs.
   *  While null, no homework photo has a deletion date. */
  photoDeletionStart: string | null;
  /** ARU-107 AC 5–6: a one-time link (60 s) to a ZIP of the signed-in user's own stored homework photos: all of them,
   *  or one course's part of at most 50. Throws PHOTOS_ZIP_ERROR when no link can be made. */
  requestPhotoZip: (input?: { courseId?: string; part?: number }) => Promise<string>;
  /** ARU-65: paid courses with their periods. Only loaded for accountants and the teacher (empty for everyone else). */
  courseBilling: CourseBilling[];
  /** Teacher only (ARU-65): turn Accountant on or off for an approved mentor. Takes effect on their next refresh. */
  setAccountant: (userId: string, on: boolean) => Promise<void>;
  /** An accountant selects a paid course with its period and handles it (ARU-232). If another accountant was first,
   *  it is refused with db.billing_taken. */
  selectPaidCourse: (courseId: string, startDay: number, endDay: number) => Promise<void>;
  /** ARU-232: an accountant takes over a paid course nobody handles; another accountant's is db.billing_taken. */
  takePaidCourse: (courseId: string) => Promise<void>;
  /** ARU-239: the teacher moves a paid course to another accountant, or to nobody (null). The same one again is a
   *  no-op. Refused with db.billing_reassign_teacher_only / _not_accountant / _not_paid; the store reloads either way. */
  reassignPaidCourse: (courseId: string, accountantId: string | null) => Promise<void>;
  /** An accountant or the teacher changes a paid course's period (applies from this month on). */
  setBillingPeriod: (courseId: string, startDay: number, endDay: number) => Promise<void>;
  /** An accountant unselects a paid course they handle, for everyone. Already gone counts as done; another's or a
   *  free course is db.billing_unselect_not_yours (ARU-232). */
  unselectPaidCourse: (courseId: string) => Promise<void>;
  /** ARU-66: Paid marks of current listeners of paid courses (accountants and the teacher; empty for others). */
  coursePayments: CoursePayment[];
  /** ARU-66: exemptions of current listeners of paid courses (accountants and the teacher; empty for others). */
  paymentExemptions: PaymentExemption[];
  /** ARU-66: marks a listener Paid for `month` (YYYY-MM-01, device-local). Marking again is a no-op. */
  markPaid: (courseId: string, userId: string, month: string) => Promise<void>;
  /** ARU-66: removes the listener's Paid mark for `month`, whoever made it. */
  undoPaid: (courseId: string, userId: string, month: string) => Promise<void>;
  /** ARU-66: sets (true) or clears (false) a listener's exemption. Repeats are no-ops. */
  setExempt: (courseId: string, userId: string, exempt: boolean) => Promise<void>;
  /** ARU-66: the signed-in listener's own due courses for `today` (YYYY-MM-DD, device-local). Throws on error. */
  loadPaymentDues: (today: string) => Promise<PaymentDue[]>;
  /** ARU-99: payment requests of current listeners of paid courses (accountants and the teacher; empty for others).
   *  Live. Which of them are still waiting is decided by waitingRequests() in billing.ts. */
  paymentRequests: PaymentRequest[];
  /** ARU-99: the signed-in listener's own request for a course and month (YYYY-MM-01), or null. Throws on error. */
  loadMyPaymentRequest: (courseId: string, month: string) => Promise<PaymentRequest | null>;
  /** ARU-99: sends (or, with one already sent this month, replaces) the listener's request with a new proof. Uploads
   *  the file under a new name, saves the row, then deletes the old proof (best effort). If saving the row fails, the
   *  new file is removed again and nothing changes. */
  sendPaymentRequest: (courseId: string, month: string, proof: PickedProof) => Promise<void>;
  /** ARU-99: a signed link to a proof (the sender, accountants and the teacher; RLS decides). */
  getPaymentProofUrl: (path: string, options?: { expiresIn?: number; download?: string }) => Promise<string>;
  /** New messages from others per course chat since the user last read it (ARU-31). 0 while that chat is open. */
  unreadCount: (courseId: string) => number;
  /** Marks a chat read up to `upToMessageId` (the newest message shown), by that message's server time. Clears the
   *  count at once; a failed save (e.g. offline) is ignored and the count comes back on the next refetch. */
  markChatRead: (courseId: string, upToMessageId: string) => Promise<void>;
  /** The chat that is open on screen (or null): its messages are read as they arrive, so it never shows a count. */
  setActiveChat: (courseId: string | null) => void;
  /** New general chat messages from others since the user last read it (ARU-72). 0 while the general chat is open.
   *  Kept apart from the course counts, so the two never affect each other. */
  generalUnreadCount: number;
  /** Marks the general chat read up to `upToMessageId` (the newest message shown), by its server time. Clears the
   *  count at once; a failed save (e.g. offline) is ignored and the count comes back on the next refetch. */
  markGeneralChatRead: (upToMessageId: string) => Promise<void>;
  /** Whether the general chat is open on screen: its messages are read as they arrive, so it never shows a count. */
  setGeneralChatOpen: (open: boolean) => void;
  /** ARU-158: the teacher's reports: open ones and those resolved in the last 30 days (empty for everyone else). */
  contentReports: ContentReport[];
  /** Refetches the teacher's reports (the Reports screen, on focus). */
  loadReports: () => Promise<void>;
  /** ARU-158 AC 2-4: reports content I can see and didn't write. The database refuses duplicates and the rest. */
  reportContent: (input: { kind: ContentKind; contentId: string; reason: ReportReason; comment: string }) => Promise<void>;
  /** ARU-158 AC 8 / 9: the teacher dismisses a report (refused for a report about their own content). */
  dismissReport: (reportId: string) => Promise<void>;
  /** ARU-158 AC 7: the teacher deletes the reported content (a PDF with its file), then every open report on it
   *  becomes Removed. Content already gone counts as deleted; a refused delete leaves the reports open. */
  deleteReportedContent: (report: ContentReport) => Promise<void>;
  /** ARU-158 AC 11: the teacher (any chat) or a course's owner (its chat) deletes a chat message. */
  deleteChatMessage: (kind: 'course_message' | 'general_message', id: string) => Promise<void>;
  /** ARU-162: the people I've blocked (my own blocks only; nobody else can read them). Their chat messages, meeting
   *  notes, Blog posts and reviews are hidden from me: `materials` and `meetingListenerNotes` already leave them out,
   *  chats leave out their messages, and the review cards are filtered on screen (the rating stays unchanged). */
  blockedUserIds: string[];
  /** ARU-162: whether content by this author is hidden from me (never for a deleted account: no author). */
  isBlocked: (authorId: string | null | undefined) => boolean;
  /** ARU-162 AC 2 / 6: blocks a person. Their content disappears at once; blocking again does nothing. */
  blockUser: (userId: string) => Promise<void>;
  /** ARU-162 AC 5: unblocks a person; their content shows again (reloaded). */
  unblockUser: (userId: string) => Promise<void>;
};

/** Live count refetches are batched: one request at most this often while messages arrive (ARU-31). */
const UNREAD_DEBOUNCE_MS = 500;

export const MESSAGES_PAGE = 50;

const StoreContext = createContext<Store | null>(null);

type ProfileRow = {
  id: string;
  full_name: string;
  role: User['role'];
  access_status?: User['accessStatus'] | null;
  is_accountant?: boolean | null;
  language?: string | null;
  /** ARU-110: the phone language the app last saved (0052); absent before that migration runs. */
  device_language?: string | null;
  /** ARU-199: the phone's time zone the app last saved (0086); absent before that migration runs. */
  time_zone?: string | null;
};
type BillingRow = {
  course_id: string;
  start_day: number;
  end_day: number;
  selected_by: string | null;
  selected_at: string;
  accountant_id?: string | null;
};
type PaymentRow = { course_id: string; user_id: string; month: string; marked_by: string | null; marked_at: string };
type ExemptionRow = { course_id: string; user_id: string };
type DueRow = { course_id: string; deadline: string; overdue?: boolean | null };
type PaymentRequestRow = {
  id: string;
  course_id: string;
  user_id: string;
  month: string;
  proof_path: string;
  proof_type: 'image' | 'pdf';
  sent_at: string;
};
type AccessRequestRow = { id: string; full_name: string; username: string | null; created_at: string; access_status: AccessRequest['status'] };
type HomeworkRow = {
  id: string;
  student_id: string;
  course_id: string | null;
  title: string;
  description: string;
  photo_path: string | null;
  status: Homework['status'];
  checked_by: string | null;
  checked_at: string | null;
  mentor_comment: string | null;
  created_at: string;
  assignment_id?: string | null;
  /** ARU-112 (0053); undefined before that migration runs. */
  photo_removed_at?: string | null;
  /** ARU-203 (0081); undefined before that migration runs. */
  photos_removed_count?: number | null;
  /** ARU-192 (0084); undefined before that migration runs. */
  pdf_removed_at?: string | null;
};
type AssignmentRow = {
  id: string;
  meeting_id: string;
  course_id: string;
  title: string;
  description: string;
  due_at: string | null;
  created_by: string | null;
  created_at: string;
};
type CourseRow = {
  id: string;
  title: string;
  description: string;
  created_by: string;
  created_at: string;
  hidden?: boolean | null;
  discipline_id?: string | null;
  completed_at?: string | null;
  completed_by?: string | null;
  /** ARU-268: missing before 0100 runs. */
  usual_schedule?: string | null;
};
type DisciplineRow = {
  id: string;
  name: string;
  hidden: boolean;
  /** ARU-196: missing before 0087 runs. */
  description?: string | null;
  created_by: string | null;
  created_at: string;
};
type CourseMemberRow = { course_id: string; user_id: string; added_by: string | null; added_at: string };
type HomeworkCheckerRow = { course_id: string; user_id: string };
type MeetingRow = {
  id: string;
  course_id: string;
  starts_at: string;
  topic: string;
  location: string | null;
  status: MeetingStatus;
  created_by: string | null;
  created_at: string;
  status_changed_by: string | null;
  status_changed_at: string | null;
  rescheduled_at: string | null;
  homework_checked_at?: string | null;
  homework_checked_by?: string | null;
};
type AttendanceRow = { meeting_id: string; user_id: string; marked_at: string; attended?: boolean | null };
type ListenerNoteRow = {
  id: string;
  meeting_id: string;
  course_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
  updated_at: string;
  is_public?: boolean | null;
};
type AssignmentSentCountRow = { assignment_id: string; sent: number | string; listeners: number | string };
/** ARU-130: the count rows as a map by assignment id. */
function toSentCounts(data: AssignmentSentCountRow[] | null): Record<string, AssignmentSentCount> {
  return Object.fromEntries(
    (data ?? []).map((r) => [r.assignment_id, { sent: Number(r.sent), listeners: Number(r.listeners) }]),
  );
}
type MaterialLikeRow = { material_id: string; user_id: string; created_at: string };
type MaterialCommentRow = {
  id: string;
  material_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
  updated_at: string;
};
type MaterialCommentLikeRow = { comment_id: string; user_id: string; created_at: string };
type FeedbackRow = {
  id: string;
  course_id: string;
  user_id: string;
  rating: number;
  body: string;
  created_at: string;
  updated_at: string;
};
// ARU-75: references to people are null once that person deleted their account.
type MessageRow = { id: string; course_id: string; author_id: string | null; body: string; created_at: string };
type ReportRow = {
  id: string;
  reporter_id: string | null;
  content_kind: ContentKind;
  content_id: string;
  author_id: string | null;
  content_title: string | null;
  content_text: string | null;
  content_rating: number | null;
  course_id: string | null;
  course_title: string | null;
  meeting_at: string | null;
  reason: ReportReason;
  comment: string | null;
  status: ContentReport['status'];
  created_at: string;
  resolved_by: string | null;
  resolved_at: string | null;
};
type GeneralMessageRow = { id: string; author_id: string | null; body: string; created_at: string };
type UnreadRow = { course_id: string; unread: number | string };
type MaterialFileRow = {
  id: string;
  author_id: string;
  name: string;
  description: string;
  course_id: string | null;
  course_only?: boolean | null;
  storage_path: string;
  size_bytes: number | string;
  created_at: string;
  updated_at: string;
};
// ARU-166: notification_settings columns, in the app's kinds. A missing row or column reads as on (AC 8).
const NOTIFICATION_KINDS: NotificationKind[] = [
  'meeting_started',
  'new_homework',
  // ARU-170 (0072): Homework due soon, a local reminder only.
  'homework_due',
  // ARU-199 (0086): the daily homework reminder, a push from the server.
  'daily_homework',
  'homework_reviewed',
  'photo_deletion',
  'homework_submitted',
  'chat_message',
  'general_chat',
  'new_material',
  // ARU-227 (0091): a new comment on my post and a like on my comment.
  'comments',
  'meeting_notes',
  'new_account',
];
const toNotificationSettings = (row: Record<string, unknown> | undefined) =>
  Object.fromEntries(NOTIFICATION_KINDS.map((k) => [k, row?.[`notify_${k}`] !== false])) as Record<NotificationKind, boolean>;
// ARU-166: the two database calls src/lib/push.ts makes.
const pushRpc: PushRpc = (fn, args) => supabase.rpc(fn, args);

type MaterialRow = {
  id: string;
  teacher_id: string;
  title: string | null;
  body: string;
  link: string | null;
  created_at: string;
};

const toUser = (r: ProfileRow): User => ({
  id: r.id,
  name: r.full_name,
  role: r.role,
  // No column yet (migration 0021 not run): everyone counts as approved.
  accessStatus: r.access_status ?? 'approved',
  isAccountant: !!r.is_accountant,
  // ARU-108: before 0051 there is no column: never chose.
  language: r.language === 'en' || r.language === 'ru' ? r.language : undefined,
});

const toBilling = (r: BillingRow): CourseBilling => ({
  courseId: r.course_id,
  startDay: r.start_day,
  endDay: r.end_day,
  selectedById: r.selected_by,
  selectedAt: r.selected_at,
  // Before 0092 there is no column: left out, so the accountant who selected it handles it (accountantOf()).
  ...(r.accountant_id === undefined ? {} : { accountantId: r.accountant_id }),
});

const toPaymentRequest = (r: PaymentRequestRow): PaymentRequest => ({
  id: r.id,
  courseId: r.course_id,
  userId: r.user_id,
  month: String(r.month).slice(0, 10),
  proofPath: r.proof_path,
  proofType: r.proof_type,
  sentAt: r.sent_at,
});

const toPayment = (r: PaymentRow): CoursePayment => ({
  courseId: r.course_id,
  userId: r.user_id,
  // A date column; keep only YYYY-MM-DD in case a time part comes back.
  month: String(r.month).slice(0, 10),
  markedById: r.marked_by,
  markedAt: r.marked_at,
});

/** ARU-65: who reads paid courses (mirrors 0032's select policy): the teacher and approved mentor accountants. */
const seesBilling = (u: User | undefined) =>
  !!u && u.accessStatus === 'approved' && (u.role === 'teacher' || (u.role === 'mentor' && !!u.isAccountant));


const toAccessRequest = (r: AccessRequestRow): AccessRequest => ({
  id: r.id,
  name: r.full_name,
  username: r.username ?? '',
  createdAt: r.created_at,
  status: r.access_status,
});

const toHomework = (r: HomeworkRow): Homework => ({
  id: r.id,
  studentId: r.student_id,
  courseId: r.course_id ?? undefined,
  title: r.title,
  description: r.description,
  photoPath: r.photo_path ?? undefined,
  status: r.status,
  createdAt: r.created_at,
  checkedById: r.checked_by ?? undefined,
  checkedAt: r.checked_at ?? undefined,
  mentorComment: r.mentor_comment ?? undefined,
  assignmentId: r.assignment_id ?? undefined,
  photoRemovedAt: r.photo_removed_at ?? undefined,
  photosRemovedCount: r.photos_removed_count ?? undefined,
  pdfRemovedAt: r.pdf_removed_at ?? undefined,
});

const toAssignment = (r: AssignmentRow): HomeworkAssignment => ({
  id: r.id,
  meetingId: r.meeting_id,
  courseId: r.course_id,
  title: r.title,
  description: r.description,
  dueAt: r.due_at ?? undefined,
  createdById: r.created_by,
  createdAt: r.created_at,
});

const toCourse = (r: CourseRow): Course => ({
  id: r.id,
  title: r.title,
  description: r.description,
  createdById: r.created_by,
  createdAt: r.created_at,
  hidden: !!r.hidden,
  disciplineId: r.discipline_id ?? undefined,
  // ARU-197: undefined before 0082 runs, and for an active course.
  completedAt: r.completed_at ?? undefined,
  completedById: r.completed_by ?? undefined,
  // ARU-268: undefined before 0100 runs, and when the course has no usual schedule.
  usualSchedule: r.usual_schedule ?? undefined,
});

const toDiscipline = (r: DisciplineRow): Discipline => ({
  id: r.id,
  name: r.name,
  hidden: !!r.hidden,
  description: r.description ?? '',
  createdById: r.created_by,
  createdAt: r.created_at,
});

export const DISCIPLINE_NAME_MAX = 100;
const DUPLICATE_DISCIPLINE = 'A discipline with this name already exists.';

const toCourseMember = (r: CourseMemberRow): CourseMember => ({
  courseId: r.course_id,
  userId: r.user_id,
  addedById: r.added_by,
  addedAt: r.added_at,
});

const toHomeworkChecker = (r: HomeworkCheckerRow): HomeworkChecker => ({ courseId: r.course_id, userId: r.user_id });

const toMeeting = (r: MeetingRow): Meeting => ({
  id: r.id,
  courseId: r.course_id,
  startsAt: r.starts_at,
  topic: r.topic,
  location: r.location ?? undefined,
  status: r.status,
  createdById: r.created_by,
  createdAt: r.created_at,
  statusChangedById: r.status_changed_by ?? undefined,
  statusChangedAt: r.status_changed_at ?? undefined,
  rescheduledAt: r.rescheduled_at ?? undefined,
  homeworkCheckedAt: r.homework_checked_at ?? undefined,
  homeworkCheckedById: r.homework_checked_by ?? undefined,
});

const toListenerNote = (r: ListenerNoteRow): MeetingListenerNote => ({
  id: r.id,
  meetingId: r.meeting_id,
  courseId: r.course_id,
  authorId: r.author_id,
  body: r.body,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  isPublic: !!r.is_public,
});

const toAttendance = (r: AttendanceRow): MeetingAttendance => ({
  meetingId: r.meeting_id,
  userId: r.user_id,
  markedAt: r.marked_at,
  // Before 0094 there is no column: left out, which reads as attended.
  ...(r.attended === false ? { attended: false } : r.attended === true ? { attended: true } : {}),
});

const toMaterialLike = (r: MaterialLikeRow): MaterialLike => ({
  materialId: r.material_id,
  userId: r.user_id,
  createdAt: r.created_at,
});

const toMaterialComment = (r: MaterialCommentRow): MaterialComment => ({
  id: r.id,
  materialId: r.material_id,
  authorId: r.author_id,
  body: r.body,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toMaterialCommentLike = (r: MaterialCommentLikeRow): MaterialCommentLike => ({
  commentId: r.comment_id,
  userId: r.user_id,
  createdAt: r.created_at,
});

const toFeedback = (r: FeedbackRow): CourseFeedback => ({
  id: r.id,
  courseId: r.course_id,
  userId: r.user_id,
  rating: r.rating,
  body: r.body,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toGeneralMessage = (r: GeneralMessageRow): GeneralMessage => ({
  id: r.id,
  authorId: r.author_id,
  body: r.body,
  createdAt: r.created_at,
});

const toReport = (r: ReportRow): ContentReport => ({
  id: r.id,
  reporterId: r.reporter_id,
  kind: r.content_kind,
  contentId: r.content_id,
  authorId: r.author_id,
  title: r.content_title ?? undefined,
  text: r.content_text ?? '',
  rating: r.content_rating ?? undefined,
  courseId: r.course_id ?? undefined,
  courseTitle: r.course_title ?? undefined,
  meetingAt: r.meeting_at ?? undefined,
  reason: r.reason,
  comment: r.comment ?? undefined,
  status: r.status,
  createdAt: r.created_at,
  resolvedById: r.resolved_by,
  resolvedAt: r.resolved_at ?? undefined,
});

/** ARU-158 AC 6: resolved reports stay listed this long. */
const RESOLVED_REPORT_DAYS = 30;

/** ARU-158: a PDF delete RLS refused (the row is still there). */
export const CANT_DELETE_CONTENT = "You can't delete this content.";

const toMessage = (r: MessageRow): CourseMessage => ({
  id: r.id,
  courseId: r.course_id,
  authorId: r.author_id,
  body: r.body,
  createdAt: r.created_at,
});

const toMaterial = (r: MaterialRow): Material => ({
  id: r.id,
  teacherId: r.teacher_id,
  // ARU-256: a post without a title (null, or blank from an older row) has no title here.
  title: r.title?.trim() ? r.title : undefined,
  body: r.body,
  link: r.link ?? undefined,
  createdAt: r.created_at,
});

const toMaterialFile = (r: MaterialFileRow): MaterialFile => ({
  id: r.id,
  authorId: r.author_id,
  name: r.name,
  description: r.description,
  courseId: r.course_id ?? undefined,
  // Without a course an item is visible to everyone (ARU-42).
  courseOnly: !!r.course_only && !!r.course_id,
  storagePath: r.storage_path,
  // bigint may arrive as a string.
  sizeBytes: Number(r.size_bytes),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

type ListenerHomeworkRow = { id: string; photo_path: string | null };

/** ARU-75: the readable message for a failed delete-account call. The function answers {"error": "<message>"}; no
 *  answer at all (offline) or an unreadable one gets a generic message. */
/** ARU-165: an Edge Function's error answer ({ code, error }), 'offline' when it never arrived, or null. */
async function functionAnswer(error: unknown): Promise<{ code?: string; error?: string } | 'offline' | null> {
  const e = error as { name?: string; context?: { json?: () => Promise<unknown> } };
  if (e?.name === 'FunctionsFetchError') return 'offline';
  if (typeof e?.context?.json !== 'function') return null;
  try {
    const body = (await e.context.json()) as { code?: unknown; error?: unknown } | null;
    return {
      code: typeof body?.code === 'string' ? body.code : undefined,
      error: typeof body?.error === 'string' ? body.error : undefined,
    };
  } catch {
    return null;
  }
}

async function deleteErrorMessage(error: unknown, failed: string = DELETE_FAILED): Promise<string> {
  const e = error as { name?: string; context?: { json?: () => Promise<unknown>; status?: number } };
  if (e?.name === 'FunctionsFetchError') return DELETE_OFFLINE;
  if (typeof e?.context?.json === 'function') {
    try {
      const body = (await e.context.json()) as { error?: unknown } | null;
      if (typeof body?.error === 'string' && body.error) return body.error;
    } catch {
      // Not JSON (e.g. a gateway error page).
    }
  }
  return failed;
}

type Result = { error: { message: string; code?: string; hint?: string | null; details?: string | null } | null };

/** A failed database call: its message in the user's language (ARU-111; English unchanged). */
function check(res: Result) {
  if (res.error) throw new Error(dbErrorMessage(res.error));
}

/** Like check(), but a duplicate primary key means an earlier attempt already saved this row. */
function checkInsert(res: Result) {
  if (res.error?.code === '23505') return;
  check(res);
}

/** Postgres "no data found": the course or discipline doesn't exist (any more). */
const NOT_FOUND = 'P0002';

/** "Could not find the function" from PostgREST: a migration that adds it hasn't run yet. */
const NO_FUNCTION = 'PGRST202';

/**
 * ARU-85 / ARU-83 / ARU-99: deletes a course or a discipline with everything in it. 1. Storage files first (SQL
 * can't delete them): homework photos and payment proofs. If this fails, nothing else has changed. remove() silently
 * skips objects it may not delete, so the files are listed again and any left over is an error. 2. The rows, in one
 * transaction. "Not found" (P0002) at any step means an earlier attempt already deleted it: done.
 */
async function deleteWithStorageFiles(what: 'course' | 'discipline', args: Record<string, string>) {
  const steps = [
    {
      rpc: what === 'course' ? 'course_homework_photos' : 'discipline_homework_photos',
      column: 'photo_path',
      bucket: 'homework',
      error: `Some homework photos couldn't be deleted, so the ${what} wasn't deleted. Try again.`,
    },
    {
      // ARU-192: homework PDFs, with the same message as the photos.
      rpc: what === 'course' ? 'course_homework_pdfs' : 'discipline_homework_pdfs',
      column: 'pdf_path',
      bucket: 'homework-files',
      error: `Some homework photos couldn't be deleted, so the ${what} wasn't deleted. Try again.`,
    },
    {
      rpc: what === 'course' ? 'course_payment_proofs' : 'discipline_payment_proofs',
      column: 'proof_path',
      bucket: 'payment-proofs',
      error: `Some payment proofs couldn't be deleted, so the ${what} wasn't deleted. Try again.`,
    },
  ] as const;
  for (const step of steps) {
    // Files still in Storage; null when the course or discipline is already gone.
    const list = async () => {
      const res = await supabase.rpc(step.rpc, args);
      if (res.error?.code === NOT_FOUND) return null;
      // Before 0047 runs there are no payment proofs; before 0084, no homework PDFs.
      if (res.error?.code === NO_FUNCTION && (step.bucket === 'payment-proofs' || step.bucket === 'homework-files')) return [];
      return rows<Record<string, string>>(res).map((r) => r[step.column]);
    };
    const paths = await list();
    if (paths === null) return;
    if (paths.length) {
      check(await supabase.storage.from(step.bucket).remove(paths));
      const left = await list();
      if (left === null) return;
      if (left.length) throw new Error(step.error);
    }
  }
  const res = await supabase.rpc(what === 'course' ? 'delete_course' : 'delete_discipline', args);
  if (res.error?.code !== NOT_FOUND) check(res);
}

const NO_LONGER_LISTENER = "You're no longer a listener of this course.";

/** Course feedback writes refused by RLS mean the user isn't a listener (any more), or the course hasn't started. */
function checkFeedback(res: Result) {
  if (res.error?.code === '42501') throw new Error(NO_LONGER_LISTENER);
  if (res.error?.code === '23505') throw new Error('You have already left feedback on this course.');
  check(res);
}

const ALREADY_SENT = 'You have already sent homework for this assignment.';

/** ARU-105 AC 7: the "homework" bucket refuses a file over 10 MB or not declared as JPEG (0049); other errors (offline,
 *  a leftover that couldn't be removed) keep Storage's own message. */
export function homeworkPhotoUploadError(error: { message: string; statusCode?: string | number }) {
  const status = String(error.statusCode ?? '');
  return status === '413' || status === '415' || /maximum allowed size|too large|mime type|not supported/i.test(error.message)
    ? PHOTO_TOO_LARGE
    : error.message;
}
/**
 * ARU-192 AC 5: sends a homework with one PDF, all or nothing. The file goes to `<uid>/<homework id>/file.pdf` (the
 * only name submit_homework() accepts for it), then the homework and its PDF row are saved in one transaction. A
 * leftover of an earlier failed send of this form is removed first; a failed upload or save removes the uploaded file
 * (best effort: the daily job sweeps what is left). Throws PDF_RULE for a file that isn't a PDF up to 25 MB.
 */
async function sendHomeworkPdf(studentId: string, input: NewHomework, picked: PickedFile) {
  if (!isAllowedPdf(picked)) throw new Error(PDF_RULE);
  const path = `${studentId}/${input.id}/file.pdf`;
  const bucket = supabase.storage.from('homework-files');
  const leftover = await bucket.remove([path]);
  if (leftover.error) throw new Error(leftover.error.message);
  const file = await fetch(picked.uri).then((r) => r.arrayBuffer());
  // The picker may not know the size: check what was actually read.
  if (!file.byteLength || file.byteLength > PDF_MAX_BYTES) throw new Error(PDF_RULE);
  // Always declared as a PDF (some Android pickers give no type), so the bucket accepts it.
  const upload = await bucket.upload(path, file, { contentType: 'application/pdf' });
  if (upload.error) throw new Error(homeworkPdfUploadError(upload.error));
  const res = await supabase.rpc('submit_homework', {
    homework_id: input.id,
    course_id: input.courseId,
    assignment_id: input.assignmentId,
    title: input.title.trim(),
    description: input.description.trim(),
    photo_paths: [],
    pdf_path: path,
    pdf_name: homeworkPdfName(picked.name),
  });
  // A duplicate is either this form's earlier attempt (saved: fine) or another homework for the assignment.
  if (res.error?.code === '23505' && (await rowExists('homework', input.id))) return;
  if (res.error) {
    await bucket.remove([path]).catch(() => {});
    if (res.error.code === '23505') throw new Error(ALREADY_SENT);
  }
  checkInsert(res);
}

/** ARU-192 AC 2: the "homework-files" bucket refuses a file over 25 MB or not a PDF (0084). */
export function homeworkPdfUploadError(error: { message: string; statusCode?: string | number }) {
  const status = String(error.statusCode ?? '');
  return status === '413' || status === '415' || /maximum allowed size|too large|mime type|not supported/i.test(error.message)
    ? PDF_RULE
    : error.message;
}

/** ARU-192 edge case: a name of at most FILE_NAME_MAX characters (as Postgres counts them), keeping ".pdf". */
export function homeworkPdfName(name: string | undefined) {
  const chars = [...(name ?? '').trim()];
  if (!chars.length) return 'file.pdf';
  if (chars.length <= FILE_NAME_MAX) return chars.join('');
  const text = chars.join('');
  const ext = /\.pdf$/i.exec(text)?.[0] ?? '';
  return [...text.slice(0, text.length - ext.length)].slice(0, FILE_NAME_MAX - ext.length).join('').trimEnd() + ext;
}
const DEADLINE_PAST = 'The deadline must be in the future.';

/** Whether a row with this id exists (and is visible): tells a safe retry from a real duplicate. */
async function rowExists(table: 'homework' | 'homework_assignments', id: string) {
  const res = await supabase.from(table).select('id').eq('id', id);
  return !res.error && (res.data?.length ?? 0) > 0;
}

function rows<T>(res: Result & { data: unknown }): T[] {
  check(res);
  return (res.data as T[] | null) ?? [];
}

type HomeworkFileRow = { homework_id: string; path: string; position: number };

/** ARU-191: each homework's photos from homework_files, in order. A homework with no row there keeps its photo_path
 *  as one photo (sent before 0081 ran, or the list couldn't be loaded); photoPath is then the first photo. */
export function withPhotoLists(items: Homework[], files: HomeworkFileRow[]): Homework[] {
  const byHomework = new Map<string, HomeworkFileRow[]>();
  for (const f of files) byHomework.set(f.homework_id, [...(byHomework.get(f.homework_id) ?? []), f]);
  return items.map((h) => {
    const list = byHomework.get(h.id)?.sort((a, b) => a.position - b.position);
    const photos = list?.length ? list.map((f) => ({ path: f.path })) : h.photoPath ? [{ path: h.photoPath }] : [];
    return { ...h, photos, photoPath: photos[0]?.path };
  });
}

type HomeworkPdfRow = { homework_id: string; path: string; name: string; size: number | string | null };

/** ARU-192: each homework's PDF from homework_pdfs (a homework has at most one), with a signed link from the
 *  "homework-files" bucket; a file that is gone gets no link (as a photo). */
export async function withPdfs(items: Homework[], rows: HomeworkPdfRow[]): Promise<Homework[]> {
  if (!rows.length) return items;
  const { data } = await supabase.storage.from('homework-files').createSignedUrls(
    rows.map((r) => r.path),
    60 * 60,
  );
  const urls = new Map(data?.map((d) => [d.path, d.signedUrl]));
  const byHomework = new Map(rows.map((r) => [r.homework_id, r]));
  return items.map((h) => {
    const r = byHomework.get(h.id);
    if (!r) return h;
    return { ...h, pdf: { path: r.path, name: r.name, size: Number(r.size) || 0, url: urls.get(r.path) ?? undefined } };
  });
}

async function withSignedPhotoUrls(items: Homework[]) {
  const paths = [...new Set(items.flatMap((h) => (h.photos ?? []).map((p) => p.path)))];
  if (!paths.length) return items;
  const { data } = await supabase.storage.from('homework').createSignedUrls(paths, 60 * 60);
  const urls = new Map(data?.map((d) => [d.path, d.signedUrl]));
  return items.map((h) => {
    if (!h.photos?.length) return h;
    const photos = h.photos.map((p) => ({ ...p, url: urls.get(p.path) ?? undefined }));
    return { ...h, photos, photoUrl: photos[0].url };
  });
}

/** ARU-170: how long the store waits for a burst of loads to settle before rescheduling reminders. */
export const REMINDER_DEBOUNCE_MS = 1500;

export function StoreProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  // Every profile the database returns: approved accounts, plus all accounts for the teacher and the own row (ARU-43).
  const [profiles, setProfiles] = useState<User[]>([]);
  const [accessRequests, setAccessRequests] = useState<AccessRequest[]>([]);
  const [memberUsernames, setMemberUsernames] = useState<Record<string, string>>({});
  const [contentReports, setContentReports] = useState<ContentReport[]>([]);
  // ARU-162: the people I've blocked (ids).
  const [blockedIds, setBlockedIds] = useState<string[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<Record<NotificationKind, boolean> | undefined>(undefined);
  const [homework, setHomework] = useState<Homework[]>([]);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [materialFiles, setMaterialFiles] = useState<MaterialFile[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseMembers, setCourseMembers] = useState<CourseMember[]>([]);
  const [homeworkCheckers, setHomeworkCheckers] = useState<HomeworkChecker[]>([]);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [assignments, setAssignments] = useState<HomeworkAssignment[]>([]);
  const [attendance, setAttendance] = useState<MeetingAttendance[]>([]);
  const [meetingListenerNotes, setMeetingListenerNotes] = useState<MeetingListenerNote[]>([]);
  const [assignmentSentCounts, setAssignmentSentCounts] = useState<Record<string, AssignmentSentCount>>({});
  const [materialLikes, setMaterialLikes] = useState<MaterialLike[]>([]);
  // ARU-226: comments on Blog posts, oldest first.
  const [materialComments, setMaterialComments] = useState<MaterialComment[]>([]);
  // ARU-227: likes on Blog comments, newest first.
  const [materialCommentLikes, setMaterialCommentLikes] = useState<MaterialCommentLike[]>([]);
  const [courseFeedback, setCourseFeedback] = useState<CourseFeedback[]>([]);
  const [disciplines, setDisciplines] = useState<Discipline[]>([]);
  const [courseBilling, setCourseBilling] = useState<CourseBilling[]>([]);
  const [photoDeletionStart, setPhotoDeletionStart] = useState<string | null>(null);
  const [coursePayments, setCoursePayments] = useState<CoursePayment[]>([]);
  const [paymentExemptions, setPaymentExemptions] = useState<PaymentExemption[]>([]);
  const [paymentRequests, setPaymentRequests] = useState<PaymentRequest[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [unread, setUnread] = useState<Record<string, number>>({});
  const [activeChat, setActiveChat] = useState<string | null>(null);
  const [generalUnread, setGeneralUnread] = useState(0);
  const [generalChatOpen, setGeneralChatOpen] = useState(false);
  const [accountNotice, setAccountNotice] = useState<string | null>(null);
  // ARU-168: the own usernames row (see Store.myUsername).
  const [myUsername, setMyUsername] = useState<string | null | undefined>(undefined);
  // ARU-165: whether the own account has a saved recovery code (undefined while unknown), and the code made in this app
  // session for the Save screen (memory only: a new app start makes a new one, AC 4).
  const [recoveryCodeSaved, setRecoveryCodeSaved] = useState<boolean | undefined>(undefined);
  const [pendingRecoveryCode, setPendingRecoveryCode] = useState<string | null>(null);
  // ARU-159: the own latest agreed version (null: none; undefined while unknown).
  const [legalVersion, setLegalVersion] = useState<number | null | undefined>(undefined);

  const userId = session?.user.id;
  // ARU-157: the signed-in user as the auth handler last set it (synchronously, unlike `session`), so a load that
  // finishes after a sign-out or a switch of user can tell its answer belongs to someone else.
  const authUser = useRef<string | undefined>(undefined);
  // ARU-157: only the latest load()'s answer is used (bumped by every load and by signing out).
  const loadRequest = useRef(0);
  const applySession = useCallback((s: Session | null) => {
    authUser.current = s?.user.id;
    setSession(s);
  }, []);

  // ARU-75 AC 9: the stored session is used without asking the server, so on start, on returning to the app and when
  // the own profile is missing, ask Auth whether the user still exists. If it was deleted (e.g. on another device),
  // sign out here and say so. Network and other errors change nothing.
  const verifiedFor = useRef<string | null>(null);
  // ARU-110: the user whose phone language was last checked (once per sign-in).
  const deviceLanguageFor = useRef<string | null>(null);
  // ARU-199: the last "<user>:<time zone>" this app run tried to save, so a refused or failed save isn't repeated on
  // every reload.
  const timeZoneTried = useRef<string | null>(null);
  // ARU-180 AC 10: whether the signed-in account was last seen as the teacher. A teacher is only ever deleted with the
  // workspace, so a deleted teacher's other device says "Your account and workspace were deleted".
  const lastSeenTeacher = useRef(false);
  // ARU-180 AC 10: the account whose deactivation already cancelled this phone's reminders.
  const deactivatedFor = useRef<string | null>(null);
  const verifyUser = useCallback(async (): Promise<boolean> => {
    try {
      const { data, error } = await supabase.auth.getUser();
      if (!error || data?.user) return false;
      const e = error as { status?: number; code?: string; message?: string };
      const gone =
        e.code === 'user_not_found' || /user from sub claim in jwt does not exist|user not found/i.test(e.message ?? '');
      // ARU-165 AC 9: the session was ended on the server (a recovery on another device changed the password).
      const ended =
        e.code === 'session_not_found' || /session from session_id claim in jwt does not exist/i.test(e.message ?? '');
      if (!gone && !ended) return false;
      // The session's own user data says whether it created a workspace (ARU-146), also on a fresh app start.
      const { data: stored } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
      const teacher = lastSeenTeacher.current || !!stored.session?.user?.user_metadata?.workspace_name;
      setAccountNotice(gone ? (teacher ? WORKSPACE_DELETED : ACCOUNT_DELETED) : PASSWORD_CHANGED_SIGNED_OUT);
      // ARU-170 AC 3: the deleted (or signed-out) account's reminders go before the session does.
      await cancelAllReminders();
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
      return true;
    } catch {
      // Offline or no auth client: try again next time.
      return false;
    }
  }, []);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      applySession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => {
      applySession(s);
      if (!s) {
        // ARU-170 AC 3: however the session ended, no reminder of the previous account stays (sign-out cancels first).
        cancelAllReminders().catch(() => {});
        // Signed out: drop the previous user's data, and any load still running for them (ARU-157).
        loadRequest.current++;
        setProfiles([]);
        setAccessRequests([]);
        setContentReports([]);
        setBlockedIds([]);
        setMyUsername(undefined);
        setRecoveryCodeSaved(undefined);
        setLegalVersion(undefined);
        setPendingRecoveryCode(null);
        setNotificationSettings(undefined);
        setHomework([]);
        setMaterials([]);
        setMaterialFiles([]);
        setCourses([]);
        setCourseMembers([]);
        setHomeworkCheckers([]);
        setMeetings([]);
        setAssignments([]);
        setAttendance([]);
        setMeetingListenerNotes([]);
        setAssignmentSentCounts({});
        setMaterialLikes([]);
        setMaterialComments([]);
        setMaterialCommentLikes([]);
        setCourseFeedback([]);
        setCourseBilling([]);
        setPhotoDeletionStart(null);
        setCoursePayments([]);
        setPaymentExemptions([]);
        setUnread({});
        setActiveChat(null);
        setGeneralUnread(0);
        setGeneralChatOpen(false);
        setLoadedFor(null);
      }
    });
    return () => data.subscription.unsubscribe();
  }, [applySession]);

  // New-message counts for all the user's chats in one request (ARU-31). Only the latest request's answer is used,
  // so an older answer arriving late can't bring back a count that was just cleared. Errors keep the last counts.
  const unreadRequest = useRef(0);
  const loadUnread = useCallback(async () => {
    if (!userId) return;
    const request = ++unreadRequest.current;
    const res = await supabase.rpc('chat_unread_counts');
    if (res.error || request !== unreadRequest.current) return;
    const counts: Record<string, number> = {};
    for (const r of (res.data as UnreadRow[] | null) ?? []) counts[r.course_id] = Number(r.unread);
    setUnread(counts);
  }, [userId]);

  // The general chat's count (ARU-72), the same way: only the latest answer is used, errors keep the last count.
  const generalUnreadRequest = useRef(0);
  const loadGeneralUnread = useCallback(async () => {
    if (!userId) return;
    const request = ++generalUnreadRequest.current;
    const res = await supabase.rpc('general_chat_unread_count');
    if (res.error || request !== generalUnreadRequest.current) return;
    setGeneralUnread(Number(res.data ?? 0) || 0);
  }, [userId]);

  // ARU-226: Blog comments, oldest first. Null on an error (offline, or before 0089 runs).
  const fetchComments = useCallback(async (): Promise<MaterialComment[] | null> => {
    const res = await Promise.resolve(
      supabase
        .from('material_comments')
        .select('id, material_id, author_id, body, created_at, updated_at')
        .order('created_at')
        .order('id'),
    ).catch(() => null);
    if (!res || res.error) return null;
    return ((res.data as MaterialCommentRow[] | null) ?? []).map(toMaterialComment);
  }, []);

  // ARU-227: likes on Blog comments, newest first. Null on an error (offline, or before 0091 runs).
  const fetchCommentLikes = useCallback(async (): Promise<MaterialCommentLike[] | null> => {
    const res = await Promise.resolve(
      supabase
        .from('material_comment_likes')
        .select('comment_id, user_id, created_at')
        .order('created_at', { ascending: false }),
    ).catch(() => null);
    if (!res || res.error) return null;
    return ((res.data as MaterialCommentLikeRow[] | null) ?? []).map(toMaterialCommentLike);
  }, []);

  // ARU-158 AC 6: open reports and those resolved in the last 30 days (RLS: the teacher's workspace only). Null on error.
  const fetchReports = useCallback(async (): Promise<ContentReport[] | null> => {
    const since = new Date(Date.now() - RESOLVED_REPORT_DAYS * 24 * 60 * 60 * 1000).toISOString();
    const res = await Promise.resolve(
      supabase.from('content_reports').select('*').or(`status.eq.open,resolved_at.gte.${since}`).order('created_at'),
    ).catch(() => null);
    if (!res || res.error) return null;
    return ((res.data as ReportRow[] | null) ?? []).map(toReport);
  }, []);

  // Fetches everything the signed-in user may see. State is only set after the
  // awaits, so it is safe to call from an effect. ARU-157: after every await, an answer is dropped if a newer load
  // has started or the user signed out (or changed) meanwhile, so an older reload can't overwrite a newer one and a
  // reload finishing after sign-out can't bring the previous user's data back.
  const loadData = useCallback(async () => {
    if (!userId) return;
    const request = ++loadRequest.current;
    const current = () => request === loadRequest.current && authUser.current === userId;
    try {
      // RLS returns nothing but the own profile to an account that isn't approved (ARU-43), so these all succeed
      // (empty) for it and the app shows the waiting screen.
      const [profileRows, hw, mats, crs, members, mtgs, asgs, att, files, likes, fb, discs, listenerNotes, own, agreements, hwFiles, hwPdfs, comments, checkers, commentLikes] = await Promise.all([
        // '*' so the app keeps working if the access_status column (0021) isn't there yet.
        supabase.from('profiles').select('*').order('full_name'),
        supabase.from('homework').select('*').order('created_at', { ascending: false }),
        supabase.from('materials').select('*').order('created_at', { ascending: false }),
        supabase.from('courses').select('*').order('created_at', { ascending: false }),
        supabase.from('course_members').select('*'),
        // ARU-142 AC 10: the old official-notes columns (notes, notes_updated_*) stay in the database as a backup only.
        supabase
          .from('course_meetings')
          .select(
            'id, course_id, starts_at, topic, location, status, created_by, created_at, status_changed_by, status_changed_at, rescheduled_at, homework_checked_at, homework_checked_by',
          )
          .order('starts_at'),
        supabase.from('homework_assignments').select('*').order('created_at', { ascending: false }),
        supabase.from('meeting_attendance').select('*'),
        supabase.from('material_files').select('*').order('created_at', { ascending: false }),
        supabase.from('material_likes').select('*').order('created_at', { ascending: false }),
        supabase.from('course_feedback').select('*').order('created_at', { ascending: false }),
        supabase.from('disciplines').select('*').order('name'),
        // ARU-125: oldest first, as the Notes page lists them.
        supabase.from('meeting_listener_notes').select('*').order('created_at').order('id'),
        // ARU-168: the own username (RLS: own row only). Loaded with the profile so the Choose a username screen shows
        // before anything else. A failure (offline, or before 0067) gives null here and keeps what was known.
        Promise.resolve(supabase.from('usernames').select('username')).catch(() => null),
        // ARU-159 AC 8: the own latest agreement (RLS: own rows only), loaded with the profile so the update screen
        // shows before anything else. A failure (offline, or before 0075) gives null here and keeps what was known.
        Promise.resolve(supabase.from('legal_agreements').select('version').order('version', { ascending: false }).limit(1)).catch(
          () => null,
        ),
        // ARU-191: every homework's photos (RLS: those of homework I can read). A failure (offline, or before 0081)
        // gives null here: each homework then shows its photo_path as one photo.
        Promise.resolve(supabase.from('homework_files').select('homework_id, path, position')).catch(() => null),
        // ARU-192: every homework's PDF (RLS: those of homework I can read). A failure (offline, or before 0084) gives
        // null here: no PDFs are shown.
        Promise.resolve(supabase.from('homework_pdfs').select('homework_id, path, name, size')).catch(() => null),
        // ARU-226: every Blog comment of the workspace, oldest first (RLS: approved users). A failure (offline, or
        // before 0089) gives null here: no comments are shown.
        fetchComments(),
        // ARU-223: the homework checkers of my courses (RLS). A failure (offline, or before 0088) gives null here and
        // keeps what was known.
        Promise.resolve(supabase.from('course_homework_checkers').select('course_id, user_id')).catch(() => null),
        // ARU-227: the likes on Blog comments (RLS: approved users). A failure (offline, or before 0091) gives null
        // here and keeps what was known.
        fetchCommentLikes(),
      ]);
      if (!current()) return;
      // ARU-165: only an account with a username has a recovery code: ask whether it is saved, before the data is
      // shown, so Save your recovery code comes before anything else. A failure (offline, or before 0073) keeps what
      // was known.
      const hasUsername = !!own && !own.error && ((own.data as unknown[] | null) ?? []).length > 0;
      const savedCode = hasUsername
        ? await Promise.resolve(supabase.rpc('my_recovery_code_saved')).catch(() => null)
        : null;
      if (!current()) return;
      const photoRows = hwFiles && !hwFiles.error ? ((hwFiles.data as HomeworkFileRow[] | null) ?? []) : [];
      const pdfRows = hwPdfs && !hwPdfs.error ? ((hwPdfs.data as HomeworkPdfRow[] | null) ?? []) : [];
      const signedHomework = await withPdfs(
        await withSignedPhotoUrls(withPhotoLists(rows<HomeworkRow>(hw).map(toHomework), photoRows)),
        pdfRows,
      );
      if (!current()) return;
      const all = rows<ProfileRow>(profileRows).map(toUser);
      const me = all.find((u) => u.id === userId);
      // ARU-110 AC 2: once per sign-in (app start), save the phone language for notifications of a user who never
      // chose one. Only once 0052 has added the column; never blocks or shows an error (retried on the next start).
      const myRow = rows<ProfileRow>(profileRows).find((r) => r.id === userId);
      if (myRow && deviceLanguageFor.current !== userId) {
        deviceLanguageFor.current = userId;
        const phone = phoneLanguage();
        if ('device_language' in myRow && myRow.language == null && myRow.device_language !== phone) {
          Promise.resolve(supabase.from('profiles').update({ device_language: phone }).eq('id', userId)).catch(() => {});
        }
      }
      // ARU-199 AC 7: on every load, save the phone's (or browser's) time zone when it differs from the saved one, so
      // the daily homework reminder comes at the local 18:00, also after travelling. Whatever the language choice.
      // Only once 0086 has added the column; nothing is saved when the phone gives no zone; never blocks or shows an
      // error (a name the server refuses is tried once per app run).
      if (myRow && 'time_zone' in myRow) {
        const zone = phoneTimeZone();
        const attempt = `${userId}:${zone}`;
        if (zone && myRow.time_zone !== zone && timeZoneTried.current !== attempt) {
          timeZoneTried.current = attempt;
          Promise.resolve(supabase.from('profiles').update({ time_zone: zone }).eq('id', userId)).catch(() => {});
        }
      }
      // ARU-75 AC 9: once per sign-in (app start), and whenever the own profile is missing (the account may have been
      // deleted on another device), check the user with the server.
      if (!me || verifiedFor.current !== userId) {
        verifiedFor.current = userId;
        verifyUser().catch(() => {});
      }
      setProfiles(all);
      if (own && !own.error) {
        setMyUsername(((own.data as { username: string }[] | null) ?? [])[0]?.username ?? null);
      }
      if (savedCode && !savedCode.error) setRecoveryCodeSaved(savedCode.data === true);
      if (agreements && !agreements.error) {
        setLegalVersion(((agreements.data as { version: number }[] | null) ?? [])[0]?.version ?? null);
      }
      setHomework(signedHomework);
      setMaterials(rows<MaterialRow>(mats).map(toMaterial));
      setCourses(rows<CourseRow>(crs).map(toCourse));
      setCourseMembers(rows<CourseMemberRow>(members).map(toCourseMember));
      if (checkers && !checkers.error) {
        setHomeworkCheckers(((checkers.data as HomeworkCheckerRow[] | null) ?? []).map(toHomeworkChecker));
      }
      setMeetings(rows<MeetingRow>(mtgs).map(toMeeting));
      setAssignments(rows<AssignmentRow>(asgs).map(toAssignment));
      setAttendance(rows<AttendanceRow>(att).map(toAttendance));
      // Before 0055 runs there is no table: no listener notes, and the rest of the app keeps working.
      setMeetingListenerNotes(
        listenerNotes?.error ? [] : ((listenerNotes?.data as ListenerNoteRow[] | null) ?? []).map(toListenerNote),
      );
      setMaterialFiles(rows<MaterialFileRow>(files).map(toMaterialFile));
      setMaterialLikes(rows<MaterialLikeRow>(likes).map(toMaterialLike));
      setMaterialComments(comments ?? []);
      if (commentLikes) setMaterialCommentLikes(commentLikes);
      setCourseFeedback(rows<FeedbackRow>(fb).map(toFeedback));
      // Before 0031_disciplines.sql runs there is no table: no disciplines, and the rest of the app keeps working.
      setDisciplines(discs.error ? [] : ((discs.data as DisciplineRow[] | null) ?? []).map(toDiscipline));
      if (me) lastSeenTeacher.current = me.role === 'teacher';
      // ARU-180 AC 10: the workspace was deleted. Its reminders go now (they'd open deleted meetings and homework).
      if (me?.accessStatus === 'deactivated' && deactivatedFor.current !== userId) {
        deactivatedFor.current = userId;
        cancelAllReminders().catch(() => {});
      }
      // ARU-181: no longer deactivated (joined or created a workspace), so a second deletion cancels again.
      if (me && me.accessStatus !== 'deactivated' && deactivatedFor.current === userId) deactivatedFor.current = null;
      if (me?.accessStatus !== 'approved') {
        setAssignmentSentCounts({});
        setPhotoDeletionStart(null);
        setAccessRequests([]);
        setContentReports([]);
        setBlockedIds([]);
        setUnread({});
        setGeneralUnread(0);
        setCourseBilling([]);
        setCoursePayments([]);
        setPaymentExemptions([]);
        setPaymentRequests([]);
        return;
      }
      // ARU-130 AC 4-6: one request for every loaded course. The function returns rows only for courses whose
      // meetings the user may see. A failure (offline, or before 0056 runs) leaves the counts empty, so the
      // "Homework sent" lines hide instead of showing a wrong number.
      const courseIds = rows<CourseRow>(crs).map((c) => c.id);
      if (courseIds.length) {
        const counts = await Promise.resolve(supabase.rpc('assignment_sent_counts', { courses: courseIds })).catch(
          () => ({ data: null, error: new Error('offline') }),
        );
        if (!current()) return;
        setAssignmentSentCounts(counts.error ? {} : toSentCounts(counts.data as AssignmentSentCountRow[] | null));
      } else {
        setAssignmentSentCounts({});
      }
      // ARU-107 AC 2: the deletion start date. Before 0050 runs there is no table: no date, so no deletion dates.
      const settings = await supabase.from('app_settings').select('photo_deletion_start');
      if (!current()) return;
      setPhotoDeletionStart(
        settings.error ? null : ((settings.data as { photo_deletion_start: string | null }[] | null)?.[0]?.photo_deletion_start ?? null),
      );
      // ARU-65: paid courses, only for those who may read them (students and other mentors make no request).
      // ARU-66: the same people read Paid marks and exemptions (RLS: current listeners of paid courses only).
      if (seesBilling(me)) {
        const [bill, pays, exempts, requests] = await Promise.all([
          supabase.from('course_billing').select('*'),
          supabase.from('course_payments').select('*'),
          supabase.from('course_payment_exemptions').select('*'),
          // ARU-99: RLS returns only current listeners' requests of paid courses the caller can see.
          supabase.from('course_payment_requests').select('*'),
        ]);
        if (!current()) return;
        // Before 0032 / 0039 run there is no table: no paid courses, marks or exemptions.
        setCourseBilling(bill.error ? [] : ((bill.data as BillingRow[] | null) ?? []).map(toBilling));
        setCoursePayments(pays.error ? [] : ((pays.data as PaymentRow[] | null) ?? []).map(toPayment));
        setPaymentExemptions(
          exempts.error
            ? []
            : ((exempts.data as ExemptionRow[] | null) ?? []).map((r) => ({ courseId: r.course_id, userId: r.user_id })),
        );
        // Before 0047 runs there is no table: no requests.
        setPaymentRequests(
          requests.error ? [] : ((requests.data as PaymentRequestRow[] | null) ?? []).map(toPaymentRequest),
        );
      } else {
        setCourseBilling([]);
        setCoursePayments([]);
        setPaymentExemptions([]);
        setPaymentRequests([]);
      }
      // Requests for the teacher's Manage roles screen. Not live: they refresh with every load.
      if (me.role === 'teacher') {
        // ARU-169 AC 1: the members' usernames load and refresh together with the requests (analysis note 6).
        const [req, reports, names] = await Promise.all([
          supabase.rpc('access_requests'),
          fetchReports(),
          Promise.resolve(supabase.rpc('workspace_usernames')).catch(() => null),
        ]);
        if (!current()) return;
        setAccessRequests(req.error ? [] : ((req.data as AccessRequestRow[] | null) ?? []).map(toAccessRequest));
        // On an error (offline, or before 0074 runs) the last known usernames stay.
        if (names && !names.error) {
          setMemberUsernames(
            Object.fromEntries(
              ((names.data as { user_id: string; username: string }[] | null) ?? []).map((r) => [r.user_id, r.username]),
            ),
          );
        }
        // ARU-158: the Reports row's count. Before 0064 runs there is no table: no reports.
        if (reports) setContentReports(reports);
        else setContentReports([]);
      } else {
        setAccessRequests([]);
        setMemberUsernames({});
        setContentReports([]);
      }
      // ARU-162: my blocks (RLS: own rows only). On an error (offline, or before 0066 runs) the last known blocks stay,
      // so a blocked person's content doesn't come back because of one failed request.
      const blocks = await Promise.resolve(supabase.from('user_blocks').select('blocked_id')).catch(() => null);
      if (!current()) return;
      if (blocks && !blocks.error) {
        setBlockedIds(((blocks.data as { blocked_id: string }[] | null) ?? []).map((b) => b.blocked_id));
      }
      await Promise.all([loadUnread().catch(() => {}), loadGeneralUnread().catch(() => {})]);
    } finally {
      // A dropped answer leaves "loaded" to the load that replaced it (or to the next user's first load).
      if (current()) setLoadedFor(userId);
    }
  }, [userId, loadUnread, loadGeneralUnread, verifyUser, fetchReports, fetchComments, fetchCommentLikes]);

  // ARU-198 AC 9: the newest load() still running, so a notification tap waits for it (e.g. the one that starts when
  // Sham comes back from the background, ARU-156) instead of starting a second one.
  const loadInFlight = useRef<Promise<void> | null>(null);
  const load = useCallback(() => {
    const running = loadData();
    loadInFlight.current = running;
    const done = () => {
      if (loadInFlight.current === running) loadInFlight.current = null;
    };
    running.then(done, done);
    return running;
  }, [loadData]);
  /** ARU-198 AC 9: waits for the load already running, or starts one; no spinner. Never throws. */
  const reloadOnce = useCallback(() => (loadInFlight.current ?? load()).catch(() => {}), [load]);

  /** User-triggered reload (pull to refresh, retry) with a spinner. */
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      await load();
    } finally {
      setLoading(false);
    }
  }, [load]);

  // Not approved yet (ARU-43): nothing to listen to.
  const waiting = profiles.some((u) => u.id === userId && u.accessStatus !== 'approved');
  // ARU-65: only accountants and the teacher listen to paid-course changes.
  const listensToBilling = seesBilling(profiles.find((u) => u.id === userId));

  useEffect(() => {
    if (!userId) return;
    load().catch(() => {});
  }, [userId, load]);

  // ARU-75 AC 9: check the user with the server every time the app comes back to the foreground (on start: load()).
  useEffect(() => {
    if (!userId) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') verifyUser().catch(() => {});
    });
    return () => sub.remove();
  }, [userId, verifyUser]);

  // ARU-162 AC 4: the live handlers below read my blocks through a ref, so a block doesn't restart the channel.
  const blockedRef = useRef<string[]>([]);
  useEffect(() => {
    blockedRef.current = blockedIds;
  }, [blockedIds]);

  // Live updates start once the first load has said whether the account is approved.
  const firstLoadDone = !!userId && loadedFor === userId;
  useEffect(() => {
    if (!userId || !firstLoadDone || waiting) return;
    let unreadTimer: ReturnType<typeof setTimeout> | null = null;
    let generalUnreadTimer: ReturnType<typeof setTimeout> | null = null;
    // Live updates: refetch when someone submits, checks or shares something.
    const channel = supabase
      .channel('sham-changes')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'homework' }, () => load().catch(() => {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'materials' }, () => load().catch(() => {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'material_files' }, () => load().catch(() => {}))
      // Likes (ARU-52): counts and "Liked by" update on every open device.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'material_likes' }, () => load().catch(() => {}))
      // Feedback (ARU-53): the list, the average and the course cards update on every open device.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'course_feedback' }, () => load().catch(() => {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'courses' }, () => load().catch(() => {}))
      // ARU-63: created and unhidden disciplines reach everyone; hiding reaches only the teacher (RLS).
      .on('postgres_changes', { event: '*', schema: 'public', table: 'disciplines' }, () => load().catch(() => {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'course_members' }, () => load().catch(() => {}))
      // ARU-223 AC 10: becoming or no longer being a checker changes which homework RLS returns; those rows don't come
      // through the homework feed on their own, so reload everything.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'course_homework_checkers' }, () =>
        load().catch(() => {}),
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'course_meetings' }, () => load().catch(() => {}))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'homework_assignments' }, () =>
        load().catch(() => {}),
      )
      // Any change (including an Undo, whose DELETE payload carries only the key) reloads (ARU-33).
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_attendance' }, () => load().catch(() => {}))
      // ARU-125 AC 8a: listener notes added, edited or deleted on another device.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'meeting_listener_notes' }, () =>
        load().catch(() => {}),
      )
      // A chat message refetches only the counts (one request, batched), never the full load() (ARU-31).
      // Realtime applies RLS, so only messages of chats the user is in arrive; their own never count.
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'course_messages' }, (payload) => {
        const author = (payload.new as MessageRow).author_id;
        // ARU-162 AC 4: a blocked author's message never counts (the database leaves it out too).
        if (author === userId || (author != null && blockedRef.current.includes(author))) return;
        if (unreadTimer) return;
        unreadTimer = setTimeout(() => {
          unreadTimer = null;
          loadUnread().catch(() => {});
        }, UNREAD_DEBOUNCE_MS);
      })
      // ARU-158: a deleted message may have been unread. DELETE events carry only the id (and reach every client),
      // so refetch the counts, batched the same way.
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'course_messages' }, () => {
        if (unreadTimer) return;
        unreadTimer = setTimeout(() => {
          unreadTimer = null;
          loadUnread().catch(() => {});
        }, UNREAD_DEBOUNCE_MS);
      })
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'general_messages' }, () => {
        if (generalUnreadTimer) return;
        generalUnreadTimer = setTimeout(() => {
          generalUnreadTimer = null;
          loadGeneralUnread().catch(() => {});
        }, UNREAD_DEBOUNCE_MS);
      })
      // A general chat message refetches only the general count, batched the same way (ARU-72).
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'general_messages' }, (payload) => {
        const author = (payload.new as { author_id?: string | null }).author_id;
        if (author === userId || (author != null && blockedRef.current.includes(author))) return;
        if (generalUnreadTimer) return;
        generalUnreadTimer = setTimeout(() => {
          generalUnreadTimer = null;
          loadGeneralUnread().catch(() => {});
        }, UNREAD_DEBOUNCE_MS);
      });
    if (listensToBilling) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'course_billing' }, () => load().catch(() => {}));
      // ARU-66: another accountant or the teacher marks, undoes or exempts.
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'course_payments' }, () => load().catch(() => {}));
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'course_payment_exemptions' }, () =>
        load().catch(() => {}),
      );
      // ARU-99 AC 6: a listener sends or replaces a payment request.
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'course_payment_requests' }, () =>
        load().catch(() => {}),
      );
    }
    channel.subscribe();
    // Back from the background: realtime may have missed changes and messages. ARU-156: after a real trip to the
    // background, reload everything once, so missed changes arrive and homework photos get fresh signed links (they
    // last an hour); load() refetches the counts too. Other returns to 'active' (e.g. iOS's brief 'inactive' for
    // Control Center or a system prompt) only refetch the counts.
    let previousState: string | null | undefined = AppState.currentState;
    const appState = AppState.addEventListener('change', (state) => {
      const wasInBackground = previousState === 'background';
      previousState = state;
      if (state !== 'active') return;
      if (wasInBackground) {
        load().catch(() => {});
        return;
      }
      loadUnread().catch(() => {});
      loadGeneralUnread().catch(() => {});
    });
    return () => {
      if (unreadTimer) clearTimeout(unreadTimer);
      if (generalUnreadTimer) clearTimeout(generalUnreadTimer);
      appState.remove();
      supabase.removeChannel(channel);
    };
  }, [userId, firstLoadDone, waiting, listensToBilling, load, loadUnread, loadGeneralUnread]);

  const currentUser = profiles.find((u) => u.id === userId) ?? null;
  // Only approved accounts are users of the app: pickers and lists never offer people still waiting (ARU-43).
  const users = useMemo(() => profiles.filter((u) => u.accessStatus === 'approved'), [profiles]);
  // ARU-162 AC 2: Blog posts and meeting notes of people I've blocked are left out everywhere (lists, details, the
  // meetings' Notes link). A deleted author (null) is never blocked.
  const blockedSet = useMemo(() => new Set(blockedIds), [blockedIds]);
  const isBlocked = useCallback((authorId: string | null | undefined) => !!authorId && blockedSet.has(authorId), [blockedSet]);
  const visibleMaterials = useMemo(() => materials.filter((m) => !isBlocked(m.teacherId)), [materials, isBlocked]);
  // ARU-226 AC 11: comments by people I've blocked are left out (the post page and the Blog card's count).
  const visibleComments = useMemo(
    () => materialComments.filter((c) => !isBlocked(c.authorId)),
    [materialComments, isBlocked],
  );
  const visibleListenerNotes = useMemo(
    () => meetingListenerNotes.filter((n) => !isBlocked(n.authorId)),
    [meetingListenerNotes, isBlocked],
  );
  const getUser = useCallback((id: string | undefined) => users.find((u) => u.id === id), [users]);
  const sortedCourses = useMemo(
    () => [...courses].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [courses],
  );
  const sortedMaterialFiles = useMemo(
    () => [...materialFiles].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
    [materialFiles],
  );
  const getCourse = useCallback((id: string | undefined) => courses.find((c) => c.id === id), [courses]);
  const sortedDisciplines = useMemo(
    () => [...disciplines].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })),
    [disciplines],
  );
  const getDiscipline = useCallback(
    (id: string | undefined) => (id ? disciplines.find((d) => d.id === id) : undefined),
    [disciplines],
  );
  const visibleHomework = useMemo(
    () => [...homework].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [homework],
  );

  // Stable across renders, so a screen can fetch a link once without refetching on every live update.
  const getPhotoUrl = useCallback<Store['getPhotoUrl']>(async (path, { expiresIn = 60 * 60, download } = {}) => {
    const { data, error } = await supabase.storage
      .from('homework')
      .createSignedUrl(path, expiresIn, download ? { download } : undefined);
    if (error || !data?.signedUrl) throw new Error(error?.message ?? 'No photo link.');
    return data.signedUrl;
  }, []);

  // Stable, so the chat screen can call it from effects without re-running them on every store update.
  // ARU-166: the own row only (RLS); none means every switch on. Not in load(): the Notifications page refetches it.
  const loadNotificationSettings = useCallback(async () => {
    if (!userId) return;
    const res = await supabase.from('notification_settings').select('*').eq('user_id', userId);
    check(res);
    setNotificationSettings(toNotificationSettings(((res.data as Record<string, unknown>[] | null) ?? [])[0]));
  }, [userId]);

  // ARU-166 AC 2 / AC 3 / AC 5: register this phone (or remove its registration) on app open and every return to the
  // foreground, once the first load has said whether the account is approved. Waiting and declined accounts only
  // unregister. Never asks for permission (AC 1) and never shows an error.
  const syncPushDevice = useCallback(async () => {
    if (!userId) return;
    await syncPushRegistration(pushRpc, !waiting);
  }, [userId, waiting]);
  useEffect(() => {
    if (!userId || !firstLoadDone) return;
    syncPushDevice().catch(() => {});
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') syncPushDevice().catch(() => {});
    });
    return () => sub.remove();
  }, [userId, firstLoadDone, syncPushDevice]);

  // ARU-170: local reminders. After every load (app start, pull to refresh, a live update, back to the foreground), a
  // language change or a switch flip, the set is computed from the loaded data and put on the phone (AC 1). Debounced,
  // because live updates come in bursts; an unchanged set isn't rescheduled (analysis note 2). The switches aren't part
  // of load(): until they are loaded nothing changes on the phone, and every data change tries loading them again.
  const reminderUser = profiles.find((u) => u.id === userId);
  const reminderApproved = reminderUser?.accessStatus === 'approved';
  const reminderLang = reminderUser?.language ?? phoneLanguage();
  useEffect(() => {
    if (!userId || !firstLoadDone || !reminderUser) return;
    const timer = setTimeout(() => {
      if (reminderApproved && !notificationSettings) {
        loadNotificationSettings().catch(() => {});
        return;
      }
      const reminders =
        reminderApproved && notificationSettings
          ? remindersFor({
              userId,
              role: reminderUser.role,
              settings: notificationSettings,
              courses,
              courseMembers,
              meetings,
              assignments,
              homework,
              photoDeletionStart,
              now: new Date(),
              lang: reminderLang,
            })
          : [];
      syncReminders({ approved: reminderApproved, reminders }).catch(() => {});
    }, REMINDER_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [
    userId,
    firstLoadDone,
    reminderUser,
    reminderApproved,
    reminderLang,
    notificationSettings,
    loadNotificationSettings,
    courses,
    courseMembers,
    meetings,
    assignments,
    homework,
    photoDeletionStart,
  ]);

  const markChatRead = useCallback<Store['markChatRead']>(
    async (courseId, upToMessageId) => {
      // Clear at once (and drop any count request in flight), then save; the refetch after the save is the truth.
      unreadRequest.current++;
      setUnread((counts) => (counts[courseId] ? { ...counts, [courseId]: 0 } : counts));
      const res = await supabase.rpc('mark_chat_read', { course: courseId, upto: upToMessageId });
      if (res.error) return;
      await loadUnread().catch(() => {});
    },
    [loadUnread],
  );

  const markGeneralChatRead = useCallback<Store['markGeneralChatRead']>(
    async (upToMessageId) => {
      generalUnreadRequest.current++;
      setGeneralUnread(0);
      const res = await supabase.rpc('mark_general_chat_read', { upto: upToMessageId });
      if (res.error) return;
      await loadGeneralUnread().catch(() => {});
    },
    [loadGeneralUnread],
  );

  // The PDF first (removing a file that is already gone is not an error), then the row. The number of rows deleted
  // (0: RLS refused it, or it was already gone).
  const removePdf = async (id: string, storagePath: string) => {
    check(await supabase.storage.from('materials').remove([storagePath]));
    return rows<{ id: string }>(await supabase.from('material_files').delete().eq('id', id).select('id')).length;
  };

  // ARU-158: a chat message, Blog post or review through delete_content() (0064), which checks who may delete it.
  // Content that is already gone is not an error.
  const deleteThroughFunction = async (
    kind: 'course_message' | 'general_message' | 'blog_post' | 'review' | 'blog_comment',
    id: string,
  ) => {
    check(await supabase.rpc('delete_content', { kind, content: id }));
  };

  // ARU-158 AC 7: delete a reported piece of content through its usual path. Already gone counts as deleted.
  const deleteContent = async (kind: ContentKind, id: string) => {
    if (kind === 'meeting_note') {
      const res = await supabase.rpc('delete_meeting_listener_notes', { note: id });
      // "Not found": deleted already. Any other refusal (e.g. a note made private since) leaves the report open.
      if (res.error?.code !== NOT_FOUND) check(res);
      return;
    }
    if (kind === 'pdf') {
      let path = materialFiles.find((f) => f.id === id)?.storagePath;
      if (!path) {
        const res = await supabase.from('material_files').select('storage_path').eq('id', id);
        check(res);
        path = (res.data as { storage_path: string }[] | null)?.[0]?.storage_path;
      }
      if (!path) return;
      if (!(await removePdf(id, path))) {
        const still = await supabase.from('material_files').select('id').eq('id', id);
        check(still);
        if (still.data?.length) throw new Error(CANT_DELETE_CONTENT);
      }
      return;
    }
    await deleteThroughFunction(kind, id);
  };

  // ARU-226: only the comments, so adding, editing or deleting one doesn't reload everything.
  // ARU-227: their likes come with them (other people's likes show when the post opens or is pulled to refresh).
  const refreshMaterialComments = useCallback(async () => {
    if (!userId) return;
    const [list, likes] = await Promise.all([fetchComments(), fetchCommentLikes()]);
    if (authUser.current !== userId) return;
    if (list) setMaterialComments(list);
    if (likes) setMaterialCommentLikes(likes);
  }, [userId, fetchComments, fetchCommentLikes]);

  // ARU-227: only the likes, after my own like or unlike.
  const refreshCommentLikes = useCallback(async () => {
    const likes = await fetchCommentLikes();
    if (likes && authUser.current === userId) setMaterialCommentLikes(likes);
  }, [userId, fetchCommentLikes]);

  const loadReports = useCallback(async () => {
    const reports = await fetchReports();
    if (reports) setContentReports(reports);
  }, [fetchReports]);

  const requireRole = (...roles: User['role'][]) => {
    if (!currentUser || !roles.includes(currentUser.role)) throw new Error(`Only a ${roles.join(' or ')} can do this.`);
    return currentUser;
  };

  // ARU-197: complete_course() / reopen_course(). Both are safe to retry (a second call changes nothing).
  const setCourseCompleted = async (fn: 'complete_course' | 'reopen_course', courseId: string) => {
    requireRole('teacher', 'mentor');
    const res = await Promise.resolve(supabase.rpc(fn, { course: courseId })).catch(() => null);
    // No answer from the server (offline): supabase-js reports a fetch error without a code.
    if (!res || (res.error && !res.error.hint && !res.error.code)) throw new Error(COURSE_SAVE_FAILED);
    if (res.error) throw new Error(dbErrorMessage(res.error));
    await load();
  };

  const store: Store = {
    ready,
    session,
    currentUser,
    users,
    materials: visibleMaterials,
    materialFiles: sortedMaterialFiles,
    courses: sortedCourses,
    courseMembers,
    homeworkCheckers,
    visibleHomework,
    meetings,
    assignments,
    attendance,
    meetingListenerNotes: visibleListenerNotes,
    assignmentSentCounts,
    materialLikes,
    materialComments: visibleComments,
    addMaterialComment: async (materialId, body) => {
      if (!currentUser) throw new Error('Please sign in again.');
      check(await supabase.rpc('add_material_comment', { material: materialId, new_body: body }));
      await refreshMaterialComments();
    },
    updateMaterialComment: async (id, body) => {
      if (!currentUser) throw new Error('Please sign in again.');
      const res = await supabase.rpc('update_material_comment', { comment: id, new_body: body });
      // Deleted while it was being edited: the list is reloaded, and the error says so.
      if (res.error?.code === NOT_FOUND) await refreshMaterialComments();
      check(res);
      await refreshMaterialComments();
    },
    deleteMaterialComment: async (id) => {
      const res = await supabase.rpc('delete_material_comment', { comment: id });
      // "Not found": an earlier tap or someone else already deleted it.
      if (res.error?.code !== NOT_FOUND) check(res);
      await refreshMaterialComments();
    },
    refreshMaterialComments,
    materialCommentLikes,
    likeComment: async (commentId) => {
      if (!userId) throw new Error('Please sign in again.');
      // user_id defaults to the caller; a duplicate key means an earlier tap already saved it.
      checkInsert(await supabase.from('material_comment_likes').insert({ comment_id: commentId }));
      await refreshCommentLikes();
    },
    unlikeComment: async (commentId) => {
      if (!userId) throw new Error('Please sign in again.');
      // Deleting nothing (already removed elsewhere) is fine.
      check(await supabase.from('material_comment_likes').delete().eq('comment_id', commentId).eq('user_id', userId));
      await refreshCommentLikes();
    },
    courseFeedback,
    disciplines: sortedDisciplines,
    getDiscipline,
    loading,
    dataLoaded: !!userId && loadedFor === userId,
    refresh,
    reloadOnce,
    getUser,
    getCourse,
    myUsername,
    needsUsername: !!currentUser && myUsername === null,
    needsRecoveryCode: !!currentUser && !!myUsername && recoveryCodeSaved === false,
    needsLegalAgreement: !!currentUser && needsLegalAgreement(legalVersion),
    agreeToTerms: async () => {
      const res = await Promise.resolve(supabase.rpc('agree_to_terms', { version: LEGAL_VERSION })).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        throw new Error(dbErrorMessage(res.error));
      }
      setLegalVersion((v) => Math.max(v ?? 0, LEGAL_VERSION));
    },
    getRecoveryCode: async () => {
      if (pendingRecoveryCode) return pendingRecoveryCode;
      const res = await Promise.resolve(supabase.rpc('make_recovery_code')).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        // Saved on another device meanwhile: nothing to show, the app continues.
        if (res.error.hint === 'sham:recovery_code_saved') {
          setRecoveryCodeSaved(true);
          return '';
        }
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        throw new Error(dbErrorMessage(res.error));
      }
      const code = String(res.data ?? '');
      setPendingRecoveryCode(code);
      return code;
    },
    saveRecoveryCode: async (code) => {
      const res = await Promise.resolve(supabase.rpc('save_recovery_code', { code })).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        if (res.error.hint === 'sham:recovery_code_replaced') {
          // Edge case (two devices): a newer code exists. Show a fresh one instead of marking this one saved.
          setPendingRecoveryCode(null);
          const fresh = await Promise.resolve(supabase.rpc('make_recovery_code')).catch(() => null);
          if (fresh?.error?.hint === 'sham:recovery_code_saved') {
            // The newer code was saved on the other device meanwhile: nothing left to save here.
            setRecoveryCodeSaved(true);
            return;
          }
          const next = fresh && !fresh.error ? String(fresh.data ?? '') : '';
          if (next) setPendingRecoveryCode(next);
          throw new RecoveryCodeReplaced(next);
        }
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        throw new Error(dbErrorMessage(res.error));
      }
      setPendingRecoveryCode(null);
      setRecoveryCodeSaved(true);
    },
    makeNewRecoveryCode: async (password) => {
      if (!userId) throw new Error(translate('en', 'auth.signedOut'));
      let res: { data: unknown; error: unknown };
      try {
        res = await supabase.functions.invoke('new-recovery-code', { body: { password } });
      } catch {
        throw new Error(NETWORK_ERROR);
      }
      if (res.error) {
        const answer = await functionAnswer(res.error);
        if (answer === 'offline') throw new Error(NETWORK_ERROR);
        if (answer?.code === 'wrong_password') throw new Error(WRONG_CURRENT_PASSWORD);
        if (answer?.code === 'rate_limited') throw new Error(RATE_LIMITED);
        throw new Error(GENERIC_ERROR);
      }
      const code = (res.data as { code?: unknown } | null)?.code;
      if (typeof code !== 'string' || !code) throw new Error(GENERIC_ERROR);
      // AC 7: the old code is gone on the server. Until Done the new one is unsaved: if the Save screen takes over
      // (a reload), it shows this same code.
      setPendingRecoveryCode(code);
      return code;
    },
    recoverPassword: async (username, code, newPassword) => {
      setAccountNotice(null);
      let res: { error: unknown };
      try {
        res = await supabase.functions.invoke('recover-password', {
          body: { username: normalizeUsername(username), code, password: newPassword },
        });
      } catch {
        throw new Error(NETWORK_ERROR);
      }
      if (res.error) {
        const answer = await functionAnswer(res.error);
        if (answer === 'offline') throw new Error(NETWORK_ERROR);
        if (answer?.code === 'wrong_code') throw new Error(RECOVERY_WRONG);
        if (answer?.code === 'locked') throw new Error(RECOVERY_LOCKED);
        if (answer?.code === 'weak_password') throw new Error(weakPasswordMessage(answer.error));
        throw new Error(GENERIC_ERROR);
      }
      // AC 9: signed in on this device with the new password; the Save screen then shows a new code.
      const signedIn = await supabase.auth.signInWithPassword({ email: usernameAddress(username), password: newPassword });
      if (signedIn.error) throw new Error(signInErrorMessage(signedIn.error));
    },
    chooseUsername: async (username, displayName) => {
      const res = await Promise.resolve(
        supabase.rpc('choose_username', { username: normalizeUsername(username), display_name: displayName.trim() }),
      ).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        // Edge case (two devices): saved on the other one already; reload and continue.
        if (res.error.hint === 'sham:username_already_set') {
          await load().catch(() => {});
          return;
        }
        if (res.error.hint === 'sham:username_taken') throw new Error(USERNAME_TAKEN);
        // No database code: the request didn't get through (offline, server down). Nothing was saved.
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        throw new Error(dbErrorMessage(res.error));
      }
      setMyUsername(normalizeUsername(username));
      // AC 3: the session now carries the internal address (Change password signs in with it). Offline: the app
      // continues; changePassword reads the Auth user again anyway.
      await Promise.resolve(supabase.auth.refreshSession()).catch(() => {});
      await load().catch(() => {});
    },
    signIn: async (username, password) => {
      setAccountNotice(null);
      // ARU-108 AC 7a: Auth errors in the app's wording (translated on the screen). ARU-164: a username becomes its
      // internal address; text with "@" is an older account's email (AC 8).
      const res = await supabase.auth.signInWithPassword({ email: signInAddress(username), password });
      if (res.error) throw new Error(signInErrorMessage(res.error));
    },
    signUp: async (name, username, password, workspace, language) => {
      setAccountNotice(null);
      const choice =
        workspace.kind === 'create' ? { workspace_name: workspace.name.trim() } : { invite_code: workspace.code.trim().toUpperCase() };
      // ARU-164: no email. Auth gets the username's internal address (never mailed: Confirm email is off), and the
      // database checks the username, the display name and that the address matches.
      const res = await supabase.auth.signUp({
        email: usernameAddress(username),
        password,
        // ARU-159 AC 5: the version of the documents agreed to with the checkbox, saved with the account.
        // ARU-189 AC 5: the language picked on the form, in the same step (handle_new_user(), 0080); only when the
        // switch was touched (AC 7).
        options: {
          data: {
            username: normalizeUsername(username),
            full_name: name.trim(),
            ...choice,
            terms_version: LEGAL_VERSION,
            ...(language ? { language } : {}),
          },
        },
      });
      if (res.error) throw new Error(signUpErrorMessage(res.error, workspace.kind));
      // With email confirmation on, Supabase answers an existing address with a user that has no identities instead
      // of an error (ARU-108 analysis note); kept harmlessly with it off (ARU-164 note 6): the username is taken.
      if (res.data.user && Array.isArray(res.data.user.identities) && res.data.user.identities.length === 0) {
        throw new Error(USERNAME_TAKEN);
      }
    },
    rejoinWorkspace: async (workspace) => {
      const res = await Promise.resolve(
        workspace.kind === 'create'
          ? supabase.rpc('create_my_workspace', { name: workspace.name.trim() })
          : supabase.rpc('rejoin_workspace', { invite_code: workspace.code.trim().toUpperCase() }),
      ).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        // No database code: the request didn't get through (offline, server down). Nothing changed (AC 9).
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        // AC 10: already in a workspace; show the screen for the current status.
        if (res.error.hint === 'sham:workspace_already_member') await load().catch(() => {});
        throw new Error(dbErrorMessage(res.error));
      }
      // AC 3 / AC 5: the gate switches to Waiting for approval or the tabs.
      await load().catch(() => {});
    },
    signOut: async () => {
      // ARU-170 AC 3: every reminder on this phone is cancelled first (local, so offline too).
      await cancelAllReminders();
      // ARU-166 AC 4: this phone's registration goes first; offline (or slow), sign-out still happens.
      await unregisterThisPhone(pushRpc).catch(() => {});
      check(await supabase.auth.signOut());
    },
    getWorkspaceInvite: async () => {
      const res = await supabase.rpc('my_workspace_invite');
      check(res);
      const row = ((res.data as { name: string; invite_code: string }[] | null) ?? [])[0];
      return row ? { name: row.name, code: row.invite_code } : null;
    },
    accountNotice,
    deleteAccount: async (password) => {
      if (!userId) throw new Error('You are not signed in.');
      if (currentUser?.role === 'teacher') throw new Error("The teacher's account can't be deleted.");
      let res: { error: unknown };
      try {
        res = await supabase.functions.invoke('delete-account', { body: { password } });
      } catch {
        throw new Error(DELETE_OFFLINE);
      }
      if (res.error) {
        const message = await deleteErrorMessage(res.error);
        // The account may be gone even though the answer didn't arrive (a retry after a lost response, or the app
        // was stopped half-way): then sign out with the notice instead of showing an error.
        if (await verifyUser()) return;
        throw new Error(message);
      }
      setAccountNotice(ACCOUNT_DELETED);
      // ARU-170 AC 3 (analysis note 7): the reminders go before the local session is cleared.
      await cancelAllReminders();
      // The server already ended the account; only this device's stored session is left to remove.
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    },
    deleteWorkspace: async (workspaceName, password) => {
      if (!userId) throw new Error('You are not signed in.');
      let res: { error: unknown };
      try {
        res = await supabase.functions.invoke('delete-account', { body: { password, workspace_name: workspaceName } });
      } catch {
        throw new Error(DELETE_OFFLINE);
      }
      if (res.error) {
        const message = await deleteErrorMessage(res.error, WORKSPACE_DELETE_FAILED);
        // As deleteAccount: gone already (a lost answer, or the app stopped half-way) → signed out with the notice.
        if (await verifyUser()) return;
        throw new Error(message);
      }
      setAccountNotice(WORKSPACE_DELETED);
      await cancelAllReminders();
      await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
    },
    getWorkspaceDeletionSummary: async () => {
      const res = await supabase.rpc('workspace_deletion_summary');
      check(res);
      const row = ((res.data as { name: string; other_accounts: number }[] | null) ?? [])[0];
      return row ? { name: row.name, otherAccounts: row.other_accounts } : null;
    },
    changePassword: async (currentPassword, newPassword) => {
      const me = session?.user;
      if (!me?.email || !currentUser) throw new Error(translate('en', 'auth.signedOut'));
      // Checked before any request (AC 4), so it wins over a wrong current password.
      if (newPassword === currentPassword) throw new Error(SAME_PASSWORD);
      // A stolen unlocked phone isn't enough: the current password must be right. Signing in again also gives a
      // fresh session, so the update passes with "Secure password change" turned on.
      // ARU-168 AC 5: the latest address from Auth (the account may have been moved over since this session started),
      // never a cached old email; the session's own when Auth can't be asked.
      let email = me.email;
      try {
        const latest = await supabase.auth.getUser();
        if (latest.data?.user?.id === me.id && latest.data.user.email) email = latest.data.user.email;
      } catch {
        // Keep the session's address.
      }
      const verified = await supabase.auth.signInWithPassword({ email, password: currentPassword });
      if (verified.error) {
        throw new Error(isInvalidCredentials(verified.error) ? WRONG_CURRENT_PASSWORD : authErrorMessage(verified.error));
      }
      if (verified.data.user?.id !== me.id) throw new Error(translate('en', 'auth.signInAgain'));
      const updated = await supabase.auth.updateUser({ password: newPassword });
      if (updated.error) throw new Error(authErrorMessage(updated.error));
    },
    updateMyName: async (name) => {
      if (!currentUser || (currentUser.accessStatus && currentUser.accessStatus !== 'approved')) {
        throw new Error(translate('en', 'profile.waitingApproval'));
      }
      const problem = nameProblem(name);
      if (problem) throw new Error(problem);
      const fullName = name.trim();
      const me = currentUser.id;
      const res = await supabase.from('profiles').update({ full_name: fullName }).eq('id', me).select('id');
      check(res);
      if (!res.data?.length) throw new Error(translate('en', 'profile.nameNotSaved'));
      // Every name on this device comes from profiles: show the new one right away, then refetch.
      setProfiles((all) => all.map((u) => (u.id === me ? { ...u, name: fullName } : u)));
      load().catch(() => {});
    },
    setLanguage: async (language) => {
      if (!currentUser) throw new Error(LANGUAGE_SAVE_FAILED);
      const me = currentUser.id;
      let saved = false;
      try {
        const res = await supabase.from('profiles').update({ language }).eq('id', me).select('id');
        saved = !res.error && !!res.data?.length;
      } catch {
        saved = false;
      }
      if (!saved) throw new Error(LANGUAGE_SAVE_FAILED);
      // Profiles aren't in realtime: show the new language right away.
      setProfiles((all) => all.map((u) => (u.id === me ? { ...u, language } : u)));
    },
    addHomework: async (input) => {
      // Students and mentors submit, only to courses they are a listener of, for an assignment of that course, once
      // per assignment (ARU-32; also enforced by RLS and a unique index).
      const student = requireRole('student', 'mentor');
      if (!courseMembers.some((m) => m.courseId === input.courseId && m.userId === student.id)) {
        throw new Error('You are not a listener of this course.');
      }
      // Before uploading the photos, so a rejected send leaves no stray file. A row with this form's id is an
      // earlier attempt that already saved: done.
      const sent = rows<{ id: string }>(
        await supabase
          .from('homework')
          .select('id')
          .eq('assignment_id', input.assignmentId)
          .eq('student_id', student.id),
      );
      if (sent.some((h) => h.id === input.id)) {
        await load();
        return;
      }
      if (sent.length > 0) throw new Error(ALREADY_SENT);
      // ARU-192: one PDF instead of photos (the database refuses both).
      if (input.pdf) {
        await sendHomeworkPdf(student.id, input, input.pdf);
        await load();
        return;
      }
      // ARU-191: up to 10 photos, each resized and compressed when picked (ARU-105): exactly the files the form showed.
      const uris = (input.photoUris ?? (input.photoUri ? [input.photoUri] : [])).slice(0, MAX_HOMEWORK_PHOTOS);
      // Named `<uid>/<homework id>/<n>.jpg`, the only folder submit_homework() (0081) accepts for this homework.
      const paths = uris.map((_, i) => `${student.id}/${input.id}/${i + 1}.jpg`);
      const bucket = supabase.storage.from('homework');
      if (paths.length) {
        // ARU-105 AC 10 b / ARU-191 AC 5: leftovers of an earlier failed send of this form are removed first (0049 lets
        // the sender delete them while no homework points to them), so only the photos shown now are stored. Every
        // possible name, as an earlier attempt may have had more photos. Missing files are fine; a failed removal
        // stops the send.
        const leftover = await bucket.remove(
          Array.from({ length: MAX_HOMEWORK_PHOTOS }, (_, i) => `${student.id}/${input.id}/${i + 1}.jpg`),
        );
        if (leftover.error) throw new Error(leftover.error.message);
      }
      // AC 5: all or nothing. A failed upload removes the ones uploaded so far (best effort: the next send removes
      // leftovers first, and ARU-112's daily clean-up catches a form closed without retrying).
      const uploaded: string[] = [];
      const dropUploaded = () => (uploaded.length ? bucket.remove(uploaded).catch(() => {}) : Promise.resolve());
      try {
        for (let i = 0; i < uris.length; i++) {
          const file = await fetch(uris[i]).then((r) => r.arrayBuffer());
          const upload = await bucket.upload(paths[i], file, { contentType: 'image/jpeg' });
          // "Already exists" now means the leftover couldn't be removed: a failed send, never success.
          if (upload.error) throw new Error(homeworkPhotoUploadError(upload.error));
          uploaded.push(paths[i]);
        }
      } catch (e) {
        await dropUploaded();
        throw e;
      }
      // The homework and all its photos in one transaction (0081): the mentor's "submitted" notification fires on
      // the homework insert, so a send that fails half-way saves nothing.
      const res = await supabase.rpc('submit_homework', {
        homework_id: input.id,
        course_id: input.courseId,
        assignment_id: input.assignmentId,
        title: input.title.trim(),
        description: input.description.trim(),
        photo_paths: paths,
      });
      // A duplicate is either this form's earlier attempt (saved: fine) or another homework for the assignment.
      if (res.error?.code === '23505' && (await rowExists('homework', input.id))) {
        await load();
        return;
      }
      if (res.error) {
        // ARU-105 AC 10 a: the homework wasn't saved, so its photos go too.
        await dropUploaded();
        if (res.error.code === '23505') throw new Error(ALREADY_SENT);
      }
      checkInsert(res);
      await load();
    },
    getHomeworkPdfUrl: async (path) => {
      const { data, error } = await supabase.storage.from('homework-files').createSignedUrl(path, 60);
      if (error || !data?.signedUrl) throw new Error(error?.message ?? 'No file link.');
      return data.signedUrl;
    },
    addAssignment: async (input) => {
      const owner = requireRole('teacher', 'mentor');
      if (input.dueAt && new Date(input.dueAt).getTime() <= Date.now()) throw new Error(DEADLINE_PAST);
      const res = await supabase.from('homework_assignments').insert({
        id: input.id,
        meeting_id: input.meetingId,
        course_id: input.courseId,
        title: input.title.trim(),
        description: input.description.trim(),
        due_at: input.dueAt ?? null,
        created_by: owner.id,
      });
      if (res.error?.code === '23505' && !(await rowExists('homework_assignments', input.id))) {
        throw new Error('This meeting already has homework.');
      }
      checkInsert(res);
      await load();
    },
    checkHomework: async (id, comment) => {
      // Any mentor or the teacher checks, never their own homework (also enforced by RLS).
      const mentor = requireRole('mentor', 'teacher');
      if (homework.find((h) => h.id === id)?.studentId === mentor.id) throw new Error('You cannot check your own homework.');
      check(
        await supabase
          .from('homework')
          .update({
            status: 'checked',
            checked_by: mentor.id,
            // checked_at is set by the server (ARU-107 AC 1, migration 0050).
            mentor_comment: comment.trim() || null,
          })
          .eq('id', id),
      );
      await load();
    },
    getPhotoUrl,
    addMaterial: async (input) => {
      // Teacher or mentor; teacher_id is the author's id (column name kept for history).
      const author = requireRole('teacher', 'mentor');
      check(
        await supabase.from('materials').insert({
          teacher_id: author.id,
          // ARU-256: the title is optional; empty or only spaces is saved as no title (null, never '').
          title: input.title?.trim() || null,
          body: input.body.trim(),
          link: input.link?.trim() || null,
        }),
      );
      await load();
    },
    addCourse: async (input) => {
      const creator = requireRole('teacher', 'mentor');
      checkInsert(
        await supabase.from('courses').insert({
          id: input.id,
          title: input.title.trim(),
          description: input.description.trim(),
          created_by: creator.id,
          // Hidden courses (ARU-40): RLS shows them only to the owner, listeners and the teacher.
          hidden: !!input.hidden,
          // ARU-63: only sent when chosen, so creating a course works before 0031 runs.
          ...(input.disciplineId ? { discipline_id: input.disciplineId } : {}),
        }),
      );
      await load();
    },
    addDiscipline: async ({ id, name, hidden, description }) => {
      requireRole('teacher');
      const trimmed = name.trim();
      if (!trimmed) throw new Error('Enter a name for the discipline.');
      if (trimmed.length > DISCIPLINE_NAME_MAX) {
        throw new Error(`A discipline name can be at most ${DISCIPLINE_NAME_MAX} characters.`);
      }
      // ARU-196: the description is sent only when there is one, so creating without it works before 0087 runs.
      const text = (description ?? '').trim();
      const res = await Promise.resolve(
        supabase.from('disciplines').insert({ id, name: trimmed, hidden, ...(text ? { description: text } : {}) }),
      ).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      // The unique name index answers both "already exists" and a retry of a create that went through (AC 1).
      if (res.error?.code === '23505') throw new Error(DUPLICATE_DISCIPLINE);
      // ARU-196 AC 9: no answer from the server (offline) is a fetch error without a code.
      if (res.error && !res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
      check(res);
      await load();
    },
    setDisciplineDescription: async (id, description) => {
      requireRole('teacher');
      // A plain update, as setDisciplineHidden: 0087's column grant and 0031's teacher-only policy decide.
      const res = await Promise.resolve(
        supabase.from('disciplines').update({ description: description.trim() }).eq('id', id).select('id'),
      ).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        throw new Error(dbErrorMessage(res.error));
      }
      if (!res.data?.length) throw new Error('Discipline not found.');
      await load();
    },
    setDisciplineHidden: async (id, hidden) => {
      requireRole('teacher');
      const res = await supabase.from('disciplines').update({ hidden }).eq('id', id).select('id');
      check(res);
      if (!res.data?.length) throw new Error('Discipline not found.');
      await load();
    },
    setCourseDiscipline: async (courseId, disciplineId) => {
      requireRole('teacher', 'mentor');
      check(await supabase.rpc('set_course_discipline', { course: courseId, discipline: disciplineId }));
      await load();
    },
    setCourseDescription: async (courseId, description) => {
      requireRole('teacher', 'mentor');
      const res = await Promise.resolve(
        supabase.rpc('set_course_description', { course: courseId, description: description.trim() }),
      ).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        // No answer from the server (offline): supabase-js reports a fetch error without a code.
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        throw new Error(dbErrorMessage(res.error));
      }
      await load();
    },
    setCourseTitle: async (courseId, title) => {
      requireRole('teacher', 'mentor');
      const res = await Promise.resolve(
        supabase.rpc('set_course_title', { course: courseId, title: title.trim() }),
      ).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        // No answer from the server (offline): supabase-js reports a fetch error without a code.
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        throw new Error(dbErrorMessage(res.error));
      }
      await load();
    },
    setCourseSchedule: async (courseId, schedule) => {
      requireRole('teacher', 'mentor');
      const res = await Promise.resolve(
        supabase.rpc('set_course_schedule', { course: courseId, schedule: schedule.trim() }),
      ).catch(() => null);
      if (!res) throw new Error(NETWORK_ERROR);
      if (res.error) {
        // No answer from the server (offline): supabase-js reports a fetch error without a code.
        if (!res.error.hint && !res.error.code) throw new Error(NETWORK_ERROR);
        throw new Error(dbErrorMessage(res.error));
      }
      await load();
    },
    completeCourse: (courseId) => setCourseCompleted('complete_course', courseId),
    reopenCourse: (courseId) => setCourseCompleted('reopen_course', courseId),
    changeCourseOwner: async (courseId, userId) => {
      requireRole('teacher', 'mentor');
      // Idempotent on the server: a retry after a lost response is a no-op.
      check(await supabase.rpc('change_course_owner', { course: courseId, new_owner: userId }));
      await load();
    },
    addListeners: async (courseId, userIds) => {
      const adder = requireRole('teacher', 'mentor');
      if (!userIds.length) return;
      // One insert, so it is all or nothing. A duplicate key on retry means an earlier attempt saved it.
      checkInsert(
        await supabase
          .from('course_members')
          .insert(userIds.map((userId) => ({ course_id: courseId, user_id: userId, added_by: adder.id }))),
      );
      await load();
    },
    countListenerHomework: async (courseId, userId) => {
      requireRole('teacher', 'mentor');
      // ARU-191: one row per photo (0081), so count homework, not rows.
      return new Set(
        rows<ListenerHomeworkRow>(await supabase.rpc('listener_homework_photos', { course: courseId, member: userId })).map(
          (r) => r.id,
        ),
      ).size;
    },
    removeListener: async (courseId, userId) => {
      requireRole('teacher', 'mentor');
      // 1. Which homework (and photos) go away. Security definer: works even for homework the caller can't read.
      const items = rows<ListenerHomeworkRow>(
        await supabase.rpc('listener_homework_photos', { course: courseId, member: userId }),
      );
      // 2. Photos first: Supabase only deletes storage objects through the Storage API. If this fails,
      //    nothing else has changed. Deleting a photo that is already gone is not an error (retry).
      const paths = items.map((i) => i.photo_path).filter((p): p is string => !!p);
      if (paths.length) check(await supabase.storage.from('homework').remove(paths));
      // ARU-192 AC 10: and their homework PDFs (none before 0084 runs).
      const pdfs = await supabase.rpc('listener_homework_pdfs', { course: courseId, member: userId });
      if (pdfs.error?.code !== NO_FUNCTION) {
        const pdfPaths = rows<{ pdf_path: string | null }>(pdfs)
          .map((r) => r.pdf_path)
          .filter((p): p is string => !!p);
        if (pdfPaths.length) check(await supabase.storage.from('homework-files').remove(pdfPaths));
      }
      // 3. Homework and membership in one transaction. If this fails after step 2, the listener stays with
      //    their homework minus photos, and tapping "Remove" again finishes the job.
      check(await supabase.rpc('remove_listener', { course: courseId, member: userId }));
      await load();
    },
    setHomeworkChecker: async (courseId, userId, checks) => {
      requireRole('teacher', 'mentor');
      check(await supabase.rpc('set_homework_checker', { course: courseId, member: userId, checks }));
      await load();
    },
    deleteCourse: async (courseId) => {
      requireRole('teacher');
      await deleteWithStorageFiles('course', { course: courseId });
      // Not awaited, so the caller can navigate away before the screen turns into "Course not found".
      load().catch(() => {});
    },
    deleteDiscipline: async (disciplineId) => {
      requireRole('teacher');
      await deleteWithStorageFiles('discipline', { discipline: disciplineId });
      load().catch(() => {});
    },
    deleteMaterial: async (id) => {
      requireRole('teacher', 'mentor');
      // RLS turns a forbidden delete into "0 rows, no error" (e.g. a mentor just made a student), so ask for the
      // deleted row back and treat none as a refusal instead of a silent success.
      const deleted = rows<{ id: string }>(await supabase.from('materials').delete().eq('id', id).select('id'));
      if (!deleted.length) {
        await load();
        throw new Error('You can no longer delete this material.');
      }
      await load();
    },
    addMaterialFile: async (input, { isCancelled = () => false } = {}) => {
      const author = requireRole('teacher', 'mentor');
      const fieldsError = fileFieldsError(input);
      if (fieldsError) throw new Error(fieldsError);
      if (!isAllowedPdf(input.file)) throw new Error(PDF_RULE);
      // A row with this id is an earlier attempt that already saved: done.
      if (rows<{ id: string }>(await supabase.from('material_files').select('id').eq('id', input.id)).length) {
        await load();
        return;
      }
      const file = await fetch(input.file.uri).then((r) => r.arrayBuffer());
      // The picker may not know the size: check what was actually read.
      if (!file.byteLength || file.byteLength > PDF_MAX_BYTES) throw new Error(PDF_RULE);
      // Named after the item id, so a retry finds the file it already uploaded.
      const path = `${author.id}/${input.id}.pdf`;
      const bucket = supabase.storage.from('materials');
      const upload = await bucket.upload(path, file, { contentType: 'application/pdf' });
      if (upload.error && !/already exists|duplicate/i.test(upload.error.message)) throw new Error(upload.error.message);
      const discard = async () => {
        await supabase.from('material_files').delete().eq('id', input.id);
        await bucket.remove([path]);
      };
      if (isCancelled()) {
        await discard();
        return;
      }
      checkInsert(
        await supabase.from('material_files').insert({
          id: input.id,
          author_id: author.id,
          name: input.name.trim(),
          description: input.description.trim(),
          course_id: input.courseId ?? null,
          // "No course" is always Everyone (ARU-42).
          course_only: !!input.courseId && !!input.courseOnly,
          storage_path: path,
          size_bytes: file.byteLength,
        }),
      );
      // Left while the row was being saved: take it back out.
      if (isCancelled()) await discard();
      await load();
    },
    updateMaterialFile: async (id, input) => {
      requireRole('teacher', 'mentor');
      const fieldsError = fileFieldsError(input);
      if (fieldsError) throw new Error(fieldsError);
      // RLS turns a forbidden update into "0 rows, no error": ask for the row back and treat none as a refusal.
      const updated = rows<{ id: string }>(
        await supabase
          .from('material_files')
          .update({
            name: input.name.trim(),
            description: input.description.trim(),
            course_id: input.courseId ?? null,
            course_only: !!input.courseId && !!input.courseOnly,
          })
          .eq('id', id)
          .select('id'),
      );
      await load();
      if (!updated.length) throw new Error('You can no longer edit this file.');
    },
    deleteMaterialFile: async (id) => {
      requireRole('teacher', 'mentor');
      const item = materialFiles.find((f) => f.id === id);
      if (!item) throw new Error('Material not found');
      const deleted = await removePdf(id, item.storagePath);
      await load();
      if (!deleted) throw new Error('You can no longer delete this file.');
    },
    getMaterialFileUrl: async (storagePath) => {
      const { data, error } = await supabase.storage.from('materials').createSignedUrl(storagePath, 60);
      if (error || !data?.signedUrl) throw new Error(error?.message ?? 'No file link.');
      return data.signedUrl;
    },
    addMeeting: async (input) => {
      const owner = requireRole('teacher', 'mentor');
      checkInsert(
        await supabase.from('course_meetings').insert({
          id: input.id,
          course_id: input.courseId,
          starts_at: input.startsAt,
          // No topic (ARU-129): the column default 'Meeting' is stored.
          location: input.location.trim() || null,
          created_by: owner.id,
          // ARU-264: a meeting that already happened is saved as Completed; the database checks the time with its own
          // clock and stamps the status change and the homework check (0099), so it goes straight to the history.
          ...(input.past ? { status: 'completed' as const } : {}),
        }),
      );
      await load();
    },
    setMeetingStatus: async (id, status) => {
      requireRole('teacher', 'mentor');
      check(await supabase.rpc('set_meeting_status', { meeting: id, new_status: status }));
      await load();
    },
    updateMeeting: async (id, input) => {
      requireRole('teacher', 'mentor');
      check(
        await supabase.rpc('update_meeting', {
          meeting: id,
          new_starts_at: input.startsAt,
          new_topic: input.topic,
          new_location: input.location,
        }),
      );
      await load();
    },
    deleteMeeting: async (id) => {
      requireRole('teacher', 'mentor');
      const res = await supabase.rpc('delete_meeting', { meeting: id });
      // AC 7: "Not found": deleted on another device (or by an earlier tap) already.
      if (res.error?.code !== NOT_FOUND) check(res);
      await load();
    },
    saveMyMeetingNotes: async (meetingId, body, isPublic) => {
      if (!currentUser) throw new Error('Please sign in again.');
      if (body.trim().length > NOTES_MAX) throw new Error('Notes can be at most 10,000 characters.');
      const mine = meetingListenerNotes.find((n) => n.meetingId === meetingId && n.authorId === currentUser.id);
      check(
        mine
          ? await supabase.rpc('update_meeting_listener_notes', { note: mine.id, new_body: body, publish: isPublic })
          : await supabase.rpc('add_meeting_listener_notes', { meeting: meetingId, new_body: body, publish: isPublic }),
      );
      await load();
    },
    refreshMeetingNotes: async () => {
      if (!currentUser) return;
      const res = await supabase.from('meeting_listener_notes').select('*').order('created_at').order('id');
      if (!res.error) setMeetingListenerNotes(((res.data as ListenerNoteRow[] | null) ?? []).map(toListenerNote));
    },
    deleteMeetingListenerNotes: async (id) => {
      const res = await supabase.rpc('delete_meeting_listener_notes', { note: id });
      // "Not found": an earlier tap or someone else already deleted it.
      if (res.error?.code !== NOT_FOUND) check(res);
      await load();
    },
    setMeetingHomeworkChecked: async (id, checked) => {
      requireRole('teacher', 'mentor');
      check(await supabase.rpc('set_meeting_homework_checked', { meeting: id, checked }));
      await load();
    },
    markAttendance: async (meetingId) => {
      check(await supabase.rpc('mark_attendance', { meeting: meetingId }));
      await load();
    },
    unmarkAttendance: async (meetingId) => {
      check(await supabase.rpc('unmark_attendance', { meeting: meetingId }));
      await load();
    },
    setAttendance: async (meetingId, attended) => {
      check(await supabase.rpc('set_attendance', { meeting: meetingId, attended }));
      await load();
    },
    likeMaterial: async (materialId) => {
      // user_id defaults to the caller; a duplicate key means an earlier tap already saved it.
      checkInsert(await supabase.from('material_likes').insert({ material_id: materialId }));
      await load();
    },
    unlikeMaterial: async (materialId) => {
      if (!userId) throw new Error('Please sign in again.');
      // Deleting nothing (already removed elsewhere) is fine.
      check(await supabase.from('material_likes').delete().eq('material_id', materialId).eq('user_id', userId));
      await load();
    },
    saveFeedback: async ({ id, courseId, rating, body }) => {
      const text = body.trim();
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error('Choose 1 to 5 stars.');
      if (!text) throw new Error('Write a few words about the course.');
      if (text.length > FEEDBACK_MAX) throw new Error('Feedback can be at most 1,000 characters.');
      if (id) {
        // An edit that matches no row: the user was removed as a listener (or deleted it on another device).
        const res = await supabase.from('course_feedback').update({ rating, body: text }).eq('id', id).select('id');
        checkFeedback(res);
        if (!res.data?.length) {
          await load().catch(() => {});
          throw new Error(NO_LONGER_LISTENER);
        }
      } else {
        // user_id defaults to the caller.
        checkFeedback(await supabase.from('course_feedback').insert({ course_id: courseId, rating, body: text }));
      }
      await load();
    },
    deleteFeedback: async (id) => {
      const res = await supabase.from('course_feedback').delete().eq('id', id).select('id');
      check(res);
      // Nothing deleted: either already gone (fine), or it is still there and the user can't delete it any more.
      if (!res.data?.length) {
        const still = await supabase.from('course_feedback').select('id').eq('id', id);
        if (still.data?.length) {
          await load().catch(() => {});
          throw new Error(NO_LONGER_LISTENER);
        }
      }
      await load();
    },
    loadMessages: async (courseId, before) => {
      let query = supabase
        .from('course_messages')
        .select('*')
        .eq('course_id', courseId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(MESSAGES_PAGE + 1);
      if (before) {
        // Stable cursor: older timestamp, or the same timestamp with a smaller id.
        query = query.or(
          `created_at.lt."${before.createdAt}",and(created_at.eq."${before.createdAt}",id.lt.${before.id})`,
        );
      }
      const list = rows<MessageRow>(await query).map(toMessage);
      return { messages: list.slice(0, MESSAGES_PAGE), hasMore: list.length > MESSAGES_PAGE };
    },
    sendMessage: async ({ id, courseId, body }) => {
      if (!currentUser) throw new Error('Please sign in again.');
      checkInsert(
        await supabase.from('course_messages').insert({ id, course_id: courseId, author_id: currentUser.id, body: body.trim() }),
      );
    },
    subscribeToMessages: (courseId, onMessage, onDelete) => {
      const channel = supabase
        .channel(`chat-${courseId}-${Math.random().toString(36).slice(2)}`)
        .on(
          'postgres_changes',
          { event: 'INSERT', schema: 'public', table: 'course_messages', filter: `course_id=eq.${courseId}` },
          (payload) => onMessage(toMessage(payload.new as MessageRow)),
        )
        // ARU-158 AC 11: Realtime applies no RLS or filter to DELETE events and sends only the id, so listen without a
        // filter; the chat removes the id if it shows it and ignores the rest.
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'course_messages' }, (payload) => {
          const id = (payload.old as { id?: string } | null)?.id;
          if (id) onDelete?.(id);
        })
        .subscribe();
      return () => {
        supabase.removeChannel(channel);
      };
    },
    loadGeneralMessages: async (before) => {
      let query = supabase
        .from('general_messages')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(MESSAGES_PAGE + 1);
      if (before) {
        // Same stable cursor as the course chat: older timestamp, or the same timestamp with a smaller id.
        query = query.or(
          `created_at.lt."${before.createdAt}",and(created_at.eq."${before.createdAt}",id.lt.${before.id})`,
        );
      }
      const list = rows<GeneralMessageRow>(await query).map(toGeneralMessage);
      return { messages: list.slice(0, MESSAGES_PAGE), hasMore: list.length > MESSAGES_PAGE };
    },
    sendGeneralMessage: async ({ id, body }) => {
      if (!currentUser) throw new Error('Please sign in again.');
      checkInsert(await supabase.from('general_messages').insert({ id, author_id: currentUser.id, body: body.trim() }));
    },
    subscribeToGeneralMessages: (onMessage, onDelete) => {
      const channel = supabase
        .channel(`general-chat-${Math.random().toString(36).slice(2)}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'general_messages' }, (payload) =>
          onMessage(toGeneralMessage(payload.new as GeneralMessageRow)),
        )
        // ARU-158 AC 11: deleted messages (the id only, see subscribeToMessages).
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'general_messages' }, (payload) => {
          const id = (payload.old as { id?: string } | null)?.id;
          if (id) onDelete?.(id);
        })
        .subscribe();
      return () => {
        supabase.removeChannel(channel);
      };
    },
    photoDeletionStart,
    requestPhotoZip: async (input = {}) => {
      // The function checks the caller's token itself and only ever links the caller's own photos (ARU-107 AC 7).
      let url: unknown;
      try {
        const { data, error } = await supabase.functions.invoke('homework-photos-zip', { body: input });
        if (error) throw error;
        url = (data as { url?: unknown } | null)?.url;
      } catch {
        throw new Error(PHOTOS_ZIP_ERROR);
      }
      if (typeof url !== 'string' || !url) throw new Error(PHOTOS_ZIP_ERROR);
      return url;
    },
    courseBilling,
    setAccountant: async (userId, on) => {
      requireRole('teacher');
      check(await supabase.rpc('set_accountant', { target: userId, on_off: on }));
      // profiles is not in realtime: refetch so the switch shows the saved value.
      await load();
    },
    selectPaidCourse: async (courseId, startDay, endDay) => {
      requireRole('mentor');
      const problem = periodProblem(startDay, endDay);
      if (problem) throw new Error(problem);
      // ARU-232 AC 5: a course already paid (another accountant was first) is refused with db.billing_taken; the
      // list reloads either way, so it then shows who handles it.
      const res = await supabase.rpc('select_paid_course', { course: courseId, start_day: startDay, end_day: endDay });
      await load().catch(() => {});
      check(res);
    },
    takePaidCourse: async (courseId) => {
      requireRole('mentor');
      const res = await supabase.rpc('take_paid_course', { course: courseId });
      await load().catch(() => {});
      check(res);
    },
    reassignPaidCourse: async (courseId, accountantId) => {
      requireRole('teacher');
      // AC 8: a course unselected meanwhile is refused; the reload then shows «Курс не платный».
      const res = await supabase.rpc('reassign_paid_course', { course: courseId, accountant: accountantId });
      await load().catch(() => {});
      check(res);
    },
    setBillingPeriod: async (courseId, startDay, endDay) => {
      requireRole('teacher', 'mentor');
      const problem = periodProblem(startDay, endDay);
      if (problem) throw new Error(problem);
      const res = await supabase
        .from('course_billing')
        .update({ start_day: startDay, end_day: endDay })
        .eq('course_id', courseId)
        .select('course_id');
      check(res);
      if (!res.data?.length) throw new Error('This course is no longer a paid course.');
      await load();
    },
    unselectPaidCourse: async (courseId) => {
      requireRole('mentor');
      check(await supabase.from('course_billing').delete().eq('course_id', courseId));
      await load();
    },
    coursePayments,
    paymentExemptions,
    markPaid: async (courseId, member, month) => {
      requireRole('teacher', 'mentor');
      if (!/^\d{4}-\d{2}-01$/.test(month)) throw new Error('Invalid month.');
      // marked_by and marked_at are set by the server. A duplicate means it's already marked: a safe retry.
      checkInsert(await supabase.from('course_payments').insert({ course_id: courseId, user_id: member, month }));
      await load();
    },
    undoPaid: async (courseId, member, month) => {
      requireRole('teacher', 'mentor');
      // Deleting nothing (already undone elsewhere) is fine.
      check(
        await supabase
          .from('course_payments')
          .delete()
          .eq('course_id', courseId)
          .eq('user_id', member)
          .eq('month', month),
      );
      await load();
    },
    setExempt: async (courseId, member, exempt) => {
      requireRole('teacher', 'mentor');
      if (exempt) {
        checkInsert(await supabase.from('course_payment_exemptions').insert({ course_id: courseId, user_id: member }));
      } else {
        check(await supabase.from('course_payment_exemptions').delete().eq('course_id', courseId).eq('user_id', member));
      }
      await load();
    },
    paymentRequests,
    loadMyPaymentRequest: async (courseId, month) => {
      if (!userId) return null;
      const found = rows<PaymentRequestRow>(
        await supabase
          .from('course_payment_requests')
          .select('*')
          .eq('course_id', courseId)
          .eq('user_id', userId)
          .eq('month', month),
      );
      return found.length ? toPaymentRequest(found[0]) : null;
    },
    sendPaymentRequest: async (courseId, month, proof) => {
      const me = requireRole('student', 'mentor');
      if (!/^\d{4}-\d{2}-01$/.test(month)) throw new Error('Invalid month.');
      if (!isAllowedProof(proof)) throw new Error(PROOF_RULE);
      const file = await fetch(proof.uri).then((r) => r.arrayBuffer());
      // The picker may not know the size: check what was actually read.
      if (!file.byteLength || file.byteLength > PROOF_MAX_BYTES) throw new Error(PROOF_RULE);
      const { ext, contentType } = proofFormat(proof.kind);
      // A new name for every upload, so a proof is never overwritten (no upsert, no Storage update policy).
      const path = `${me.id}/${newId()}.${ext}`;
      const bucket = supabase.storage.from('payment-proofs');
      const upload = await bucket.upload(path, file, { contentType });
      if (upload.error) throw new Error(upload.error.message);
      const fields = { proof_path: path, proof_type: proof.kind };
      const findMine = async () =>
        rows<PaymentRequestRow>(
          await supabase
            .from('course_payment_requests')
            .select('*')
            .eq('course_id', courseId)
            .eq('user_id', me.id)
            .eq('month', month),
        )[0];
      let oldPath: string | null = null;
      try {
        const existing = await findMine();
        if (existing) {
          oldPath = existing.proof_path;
          const updated = rows<{ id: string }>(
            await supabase.from('course_payment_requests').update(fields).eq('id', existing.id).select('id'),
          );
          if (!updated.length) throw new Error(NO_LONGER_LISTENER);
        } else {
          const res = await supabase
            .from('course_payment_requests')
            .insert({ course_id: courseId, month, ...fields });
          if (res.error?.code === '23505') {
            // Sent from another device (or a double tap) meanwhile: replace that one instead.
            const other = await findMine();
            if (!other) throw new Error(dbErrorMessage(res.error));
            oldPath = other.proof_path;
            check(await supabase.from('course_payment_requests').update(fields).eq('id', other.id));
          } else if (res.error?.code === '42501') {
            throw new Error(NO_LONGER_LISTENER);
          } else {
            check(res);
          }
        }
      } catch (e) {
        // Nothing was saved: take the new file back out (best effort).
        await bucket.remove([path]).catch(() => {});
        throw e;
      }
      // The row points at the new proof; the old file can go. If this fails, the row is still right.
      if (oldPath && oldPath !== path) await bucket.remove([oldPath]).catch(() => {});
    },
    getPaymentProofUrl: async (path, { expiresIn = 60 * 60, download } = {}) => {
      const { data, error } = await supabase.storage
        .from('payment-proofs')
        .createSignedUrl(path, expiresIn, download ? { download } : undefined);
      if (error || !data?.signedUrl) throw new Error(error?.message ?? 'No proof link.');
      return data.signedUrl;
    },
    loadPaymentDues: async (today) => {
      if (!userId) return [];
      const res = await supabase.rpc('my_payment_dues', { today });
      check(res);
      return ((res.data as DueRow[] | null) ?? []).map((r) => ({
        courseId: r.course_id,
        deadline: String(r.deadline).slice(0, 10),
        // ARU-148: 0061 adds the flag; a server without it still works (the hook also compares the dates).
        ...(r.overdue != null ? { overdue: !!r.overdue } : {}),
      }));
    },
    setUserRole: async (userId, role) => {
      requireRole('teacher');
      check(await supabase.rpc('set_user_role', { target: userId, new_role: role }));
      // profiles is not in realtime: refetch so the user moves to their new section.
      await load();
    },
    notificationSettings,
    loadNotificationSettings,
    setNotification: async (kind, enabled) => {
      check(await supabase.rpc('set_notification', { kind, enabled }));
      setNotificationSettings((current) => ({ ...(current ?? toNotificationSettings(undefined)), [kind]: enabled }));
    },
    syncPushDevice,
    accessRequests,
    memberUsernames,
    makeResetCode: async (target) => {
      requireRole('teacher');
      const res = await supabase.rpc('make_reset_code', { target });
      check(res);
      const row = ((res.data as { code: string; expires_at: string }[] | null) ?? [])[0];
      if (!row?.code) throw new Error(translate('en', 'common.genericError'));
      return { code: row.code, expiresAt: row.expires_at };
    },
    setAccessStatus: async (target, status) => {
      requireRole('teacher');
      check(await supabase.rpc('set_access_status', { target, new_status: status }));
      await load();
    },
    contentReports,
    loadReports,
    reportContent: async ({ kind, contentId, reason, comment }) => {
      if (!currentUser) throw new Error('Please sign in again.');
      const text = comment.trim();
      check(
        await supabase.rpc('report_content', {
          kind,
          content: contentId,
          report_reason: reason,
          report_comment: text || null,
        }),
      );
    },
    dismissReport: async (reportId) => {
      requireRole('teacher');
      check(await supabase.rpc('resolve_report', { report: reportId, new_status: 'dismissed' }));
      await loadReports();
    },
    deleteReportedContent: async (report) => {
      requireRole('teacher');
      try {
        await deleteContent(report.kind, report.contentId);
      } catch (e) {
        // Refused or offline: the report stays open (analysis note 3).
        await loadReports().catch(() => {});
        throw e;
      }
      check(await supabase.rpc('resolve_report', { report: report.id, new_status: 'removed' }));
      await load();
    },
    deleteChatMessage: async (kind, id) => {
      await deleteThroughFunction(kind, id);
    },
    blockedUserIds: blockedIds,
    isBlocked,
    blockUser: async (blockedId) => {
      if (!currentUser) throw new Error('Please sign in again.');
      // AC 6: blocking someone already blocked does nothing (no error).
      check(
        await supabase
          .from('user_blocks')
          .upsert({ blocker_id: currentUser.id, blocked_id: blockedId }, { onConflict: 'blocker_id,blocked_id', ignoreDuplicates: true }),
      );
      // AC 2: hidden at once, everywhere; the counts drop their messages (AC 4).
      setBlockedIds((ids) => (ids.includes(blockedId) ? ids : [...ids, blockedId]));
      loadUnread().catch(() => {});
      loadGeneralUnread().catch(() => {});
    },
    unblockUser: async (blockedId) => {
      if (!currentUser) throw new Error('Please sign in again.');
      check(await supabase.from('user_blocks').delete().eq('blocker_id', currentUser.id).eq('blocked_id', blockedId));
      setBlockedIds((ids) => ids.filter((id) => id !== blockedId));
      // AC 5: their content, counts included, comes back with the next load.
      await load().catch(() => {});
    },
    unreadCount: (courseId) => (courseId === activeChat ? 0 : (unread[courseId] ?? 0)),
    markChatRead,
    setActiveChat,
    generalUnreadCount: generalChatOpen ? 0 : generalUnread,
    markGeneralChatRead,
    setGeneralChatOpen,
  };

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside <StoreProvider>');
  return store;
}
