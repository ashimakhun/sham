import { ASSIGNMENT_TITLE_MAX, assignmentTitleFrom } from '@/lib/assignmentTitle';

// ARU-262 AC 3: the assignment's title is the first non-empty line of the description, trimmed, at most 200 chars.
describe('ARU-262 assignmentTitleFrom', () => {
  it('takes the first line', () => {
    expect(assignmentTitleFrom('Line one\nLine two')).toBe('Line one');
  });
  it('skips blank lines and trims', () => {
    expect(assignmentTitleFrom('\n\n  Hello  \nx')).toBe('Hello');
  });
  it('handles Windows and old Mac line breaks', () => {
    expect(assignmentTitleFrom('a\r\nb')).toBe('a');
    expect(assignmentTitleFrom('a\rb')).toBe('a');
  });
  it('cuts a long line to 200 characters', () => {
    const t = assignmentTitleFrom('я'.repeat(250));
    expect(t).toHaveLength(ASSIGNMENT_TITLE_MAX);
  });
  it('is empty for an empty or spaces-only description', () => {
    expect(assignmentTitleFrom('')).toBe('');
    expect(assignmentTitleFrom('  \n \t ')).toBe('');
  });
});
