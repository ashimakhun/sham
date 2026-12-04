import type { CourseMember, MeetingAttendance } from './types';

/**
 * Attendance of one meeting among the course's current listeners (ARU-33). Removed listeners don't count in either
 * number (their marks stay stored and count again if they are added back).
 */
export function meetingAttendance(meetingId: string, courseId: string, members: CourseMember[], marks: MeetingAttendance[]) {
  const listeners = members.filter((m) => m.courseId === courseId).map((m) => m.userId);
  const answers = new Map(marks.filter((a) => a.meetingId === meetingId).map((a) => [a.userId, a.attended !== false]));
  const attended = listeners.filter((id) => answers.get(id) === true);
  // ARU-235: listeners who answered "didn't attend".
  const notAttended = listeners.filter((id) => answers.get(id) === false);
  const notMarked = listeners.filter((id) => !answers.has(id));
  return { attended, notAttended, notMarked, total: listeners.length };
}

/** ARU-235: a user's own answer for a meeting: true, false, or null (not answered). */
export function myAttendance(meetingId: string, userId: string | undefined, marks: MeetingAttendance[]): boolean | null {
  const mark = marks.find((a) => a.meetingId === meetingId && a.userId === userId);
  return mark ? mark.attended !== false : null;
}
