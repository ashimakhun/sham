import { isOpenForAttendance } from './meetings';
import type { Course, CourseMember, Homework, HomeworkChecker, Material, MaterialComment, Meeting, MeetingListenerNote, Role, User } from './types';

/** Mirrors the "teachers and mentors create courses" RLS policy (supabase/migrations/0003_courses.sql). */
export function canCreateCourse(role: Role | undefined) {
  return role === 'teacher' || role === 'mentor';
}

/** Mirrors the course_members insert policy (supabase/migrations/0004_course_members.sql): teachers and mentors add
 *  listeners and see every course's listeners. Removing a listener is narrower since ARU-223: canRemoveListeners(). */
export function canManageListeners(role: Role | undefined) {
  return role === 'teacher' || role === 'mentor';
}

/** ARU-223 AC 9: mirrors remove_listener() and manages_course_listeners() (0088): the course's current owner or the
 *  teacher. */
export function canRemoveListeners(user: User | null | undefined, course: Course | undefined) {
  if (!user || !course) return false;
  return user.role === 'teacher' || (user.role === 'mentor' && course.createdById === user.id);
}

/** ARU-223 AC 1: mirrors set_homework_checker() (0088): the course's current owner or the teacher picks checkers. */
export function canPickHomeworkCheckers(user: User | null | undefined, course: Course | undefined) {
  return canRemoveListeners(user, course);
}

/** ARU-223: the user is a checker of the course (a mentor listener the owner or the teacher picked). */
export function isHomeworkChecker(user: User | null | undefined, courseId: string | undefined, checkers: HomeworkChecker[]) {
  return !!user && !!courseId && checkers.some((c) => c.courseId === courseId && c.userId === user.id);
}

/** ARU-223: mirrors checks_course_homework() (0088): the teacher (every course), the course's current owner, or a
 *  mentor checker of the course sees and checks its homework. */
export function checksCourseHomework(
  user: User | null | undefined,
  course: Course | undefined,
  checkers: HomeworkChecker[],
) {
  if (!user) return false;
  if (user.role === 'teacher') return true;
  if (user.role !== 'mentor' || !course) return false;
  return course.createdById === user.id || isHomeworkChecker(user, course.id, checkers);
}

/** Mirrors the homework update policy (0088, ARU-223): the course's owner, its checkers or the teacher check
 *  unchecked homework, never their own. Without the course, only the teacher's rule (every course) can hold. */
export function canCheckHomework(
  user: User | null | undefined,
  item: Homework,
  course?: Course,
  checkers: HomeworkChecker[] = [],
) {
  return (
    !!user && item.status === 'submitted' && item.studentId !== user.id && checksCourseHomework(user, course, checkers)
  );
}

/** Mirrors in_course_chat() (supabase/migrations/0006_course_chat.sql): the course owner, its listeners and the
 *  teacher are in the course chat. */
export function inCourseChat(user: User | null | undefined, course: Course, members: CourseMember[]) {
  if (!user) return false;
  return (
    user.role === 'teacher' ||
    course.createdById === user.id ||
    members.some((m) => m.courseId === course.id && m.userId === user.id)
  );
}

/** Mirrors the course_meetings insert policy and set_meeting_status() (supabase/migrations/0010_course_meetings.sql):
 *  the course's current owner or the teacher (any course) schedules meetings and sets their status. */
export function canManageMeetings(user: User | null | undefined, course: Course) {
  return !!user && (course.createdById === user.id || user.role === 'teacher');
}

/** Mirrors the course_meetings select policy: the teacher and every mentor, or a listener of the course. */
export function canSeeMeetings(user: User | null | undefined, course: Course, members: CourseMember[]) {
  if (!user) return false;
  return (
    user.role === 'teacher' ||
    user.role === 'mentor' ||
    members.some((m) => m.courseId === course.id && m.userId === user.id)
  );
}

/** ARU-223 AC 8: mirrors change_course_owner() (0088): the course's current owner or the teacher. */
export function canChangeOwner(user: User | null | undefined, course: Course | undefined) {
  return canRemoveListeners(user, course);
}

/** Mirrors delete_course() (supabase/migrations/0041_delete_course.sql, ARU-85): only the teacher deletes a course,
 *  any course (hidden ones too), never a mentor, not even the course's owner. */
export function canDeleteCourse(role: Role | undefined) {
  return role === 'teacher';
}

/** Mirrors set_user_role() (supabase/migrations/0009_roles_screen.sql): only the teacher manages roles. */
/** ARU-61: every approved account, any role, reads and posts in the general chat (mirrors is_approved(), 0021). */
export function canUseGeneralChat(user: User | null | undefined) {
  return !!user && (user.accessStatus ?? 'approved') === 'approved';
}

export function canManageRoles(role: Role | undefined) {
  return role === 'teacher';
}

/** Mirrors mark_attendance() / unmark_attendance() (0017, 0022): a current listener of the course marks their own
 *  attendance (ARU-33) of a meeting that has started and isn't canceled (ARU-45). */
export function canMarkAttendance(
  user: User | null | undefined,
  course: Course,
  members: CourseMember[],
  meeting: Meeting,
  now: number = Date.now(),
) {
  return isOpenForAttendance(meeting, now) && isCourseListener(user, course, members);
}

/** ARU-33: who sees who attended (the count and the Attendance screen): the course's current owner, the teacher, or
 *  a mentor who is not a listener of the course. The database lets every mentor read all marks; mentor listeners are
 *  hidden from others' marks in the app only (like ARU-23). */
export function canSeeAttendance(user: User | null | undefined, course: Course, members: CourseMember[]) {
  if (!user) return false;
  return (
    user.role === 'teacher' ||
    course.createdById === user.id ||
    (user.role === 'mentor' && !isCourseListener(user, course, members))
  );
}

/** ARU-224: who opens a meeting's Homework sent list and its Remind button: the teacher, the course's owner or one
 *  of its homework checkers. Mirrors can_see_homework_sent() (0090), which is checks_course_homework() (0088).
 *  Attendance keeps its own rule (canSeeAttendance). */
export function canSeeHomeworkSent(
  user: User | null | undefined,
  course: Course | undefined,
  checkers: HomeworkChecker[],
) {
  return checksCourseHomework(user, course, checkers);
}

/** ARU-60: who marks a Completed meeting's homework checked or undoes it. Mirrors set_meeting_homework_checked()
 *  (supabase/migrations/0028_meeting_homework_checked.sql): the teacher, or a mentor who isn't a listener of the course
 *  (the owner included). */
export function canCheckMeetingHomework(user: User | null | undefined, course: Course, members: CourseMember[]) {
  if (!user) return false;
  return user.role === 'teacher' || (user.role === 'mentor' && !isCourseListener(user, course, members));
}

/** Mirrors is_member() (supabase/migrations/0004_course_members.sql): the user is a listener of the course. */
export function isCourseListener(user: User | null | undefined, course: Course, members: CourseMember[]) {
  return !!user && members.some((m) => m.courseId === course.id && m.userId === user.id);
}

/** ARU-142: mirrors notes_writer() (supabase/migrations/0057_one_kind_of_notes.sql): a current listener of the
 *  course, its current owner, or the teacher. They read the course's meeting notes and write their own. */
export function isNotesWriter(user: User | null | undefined, course: Course, members: CourseMember[]) {
  if (!user) return false;
  return user.role === 'teacher' || course.createdById === user.id || isCourseListener(user, course, members);
}

/** ARU-142: mirrors add_ / update_meeting_listener_notes() (0057): a notes writer adds and edits their own notes on a
 *  Completed meeting (one entry per person and meeting). */
export function canWriteNotes(
  user: User | null | undefined,
  course: Course,
  members: CourseMember[],
  meeting: Pick<Meeting, 'status'>,
) {
  return meeting.status === 'completed' && isNotesWriter(user, course, members);
}

/** ARU-125: mirrors delete_meeting_listener_notes() (0055, unchanged by ARU-142): the author (a current listener, or
 *  any mentor — since ARU-142 a mentor outside the course no longer reads the note, so can't reach it in the app),
 *  the course's current owner, or the teacher. */
export function canDeleteListenerNote(
  user: User | null | undefined,
  course: Course,
  members: CourseMember[],
  note: Pick<MeetingListenerNote, 'authorId'>,
) {
  if (!user) return false;
  if (user.role === 'teacher' || course.createdById === user.id) return true;
  return note.authorId === user.id && (user.role === 'mentor' || isCourseListener(user, course, members));
}

/** ARU-24: a student who is not a listener of a course sees only its title and description (app-only; the
 *  courses table stays readable so titles can be listed). Mentors and the teacher always see everything. */
export function seesOnlyCourseSummary(user: User | null | undefined, course: Course, members: CourseMember[]) {
  return user?.role === 'student' && !isCourseListener(user, course, members);
}

/** ARU-158 AC 1: Report shows on content whose author is someone else (not a deleted account: no author). The
 *  database also refuses content the user can't see (report_content(), 0064). */
export function canReport(user: User | null | undefined, authorId: string | null | undefined) {
  return (
    !!user &&
    user.accessStatus !== 'pending' &&
    user.accessStatus !== 'rejected' &&
    user.accessStatus !== 'deactivated' &&
    !!authorId &&
    authorId !== user.id
  );
}

/** ARU-158 AC 11: mirrors 0064's delete policies on chat messages: the teacher in every chat, a course's current
 *  owner in that course's chat (`course` is undefined for the general chat). */
export function canDeleteChatMessage(user: User | null | undefined, course?: Pick<Course, 'createdById'>) {
  if (!user) return false;
  return user.role === 'teacher' || (!!course && course.createdById === user.id);
}

/** ARU-162 AC 1 / 6: Block shows on content whose author is someone else (not a deleted account: no author), for
 *  approved accounts. The database refuses self-blocks and other workspaces too (0066). */
export function canBlock(user: User | null | undefined, authorId: string | null | undefined) {
  return canReport(user, authorId);
}

/** ARU-226 AC 4: mirrors update_material_comment() (0089): only the author edits a comment (never a deleted
 *  account's: it has no author). */
export function canEditComment(user: User | null | undefined, comment: Pick<MaterialComment, 'authorId'>) {
  return !!user && !!comment.authorId && comment.authorId === user.id;
}

/** ARU-226 AC 5-7: mirrors delete_material_comment() (0089): the comment's author, the workspace's teacher, or the
 *  post's author while they are still a teacher or mentor (as the post's own Delete). */
export function canDeleteComment(
  user: User | null | undefined,
  post: Pick<Material, 'teacherId'>,
  comment: Pick<MaterialComment, 'authorId'>,
) {
  if (!user) return false;
  if (canEditComment(user, comment) || user.role === 'teacher') return true;
  return user.role === 'mentor' && post.teacherId === user.id;
}
