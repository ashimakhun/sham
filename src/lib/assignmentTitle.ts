/** The database limit for homework_assignments.title (0014). */
export const ASSIGNMENT_TITLE_MAX = 200;

/**
 * ARU-262: the Assign homework form has no Title field. The assignment's title (shown on cards, the meeting tile,
 * Homework sent, Add homework, Homework details and in pushes) is the first non-empty line of the description,
 * trimmed and cut to 200 characters. Returns '' when the description has no visible text.
 */
export function assignmentTitleFrom(description: string): string {
  const line = description.split(/\r\n|\r|\n/).find((l) => l.trim().length > 0) ?? '';
  return Array.from(line.trim()).slice(0, ASSIGNMENT_TITLE_MAX).join('').trim();
}
