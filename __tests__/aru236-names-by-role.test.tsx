// ARU-236: names coloured by role (mentor dark blue, student dark yellow-brown, teacher normal text, deleted / unknown
// grey), read with the role; chat drops the role badge; role badges use the same colours.
import { render, screen, within } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import AttendanceScreen from '@/app/courses/[id]/meetings/[meetingId]/attendance';
import { nameColor, nameLabel, PersonLine, PersonName, TextWithName } from '@/components/PersonName';
import { PersonRow } from '@/components/ListGroup';
import { OwnerLine, RoleBadge } from '@/components/ui';
import { colors, roleColor } from '@/lib/theme';
import type { Meeting, MeetingAttendance } from '@/lib/types';

import { fakeStore, member } from './helpers/fakeStore';
import { params, setStore } from './helpers/mocks';

jest.mock('expo-router', () => require('./helpers/mocks').expoRouter);
jest.mock('@/lib/store', () => require('./helpers/mocks').store);

const flat = (s: unknown) => StyleSheet.flatten(s as never) ?? {};
const bgOf = (el: { parent: unknown; props: { style?: unknown } } | null): unknown => {
  for (let e = el; e; e = e.parent as typeof el) {
    const bg = flat(e.props.style).backgroundColor;
    if (bg) return bg;
  }
  return undefined;
};
const MENTOR = '#1E3A8A';
const STUDENT = '#8B6914';

// Relative luminance contrast (WCAG).
function contrast(a: string, b: string) {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// A #RRGGBBAA tint as it looks over the white card.
function overWhite(rgba: string) {
  const a = parseInt(rgba.slice(7, 9), 16) / 255;
  return `#${[1, 3, 5]
    .map((i) => Math.round(parseInt(rgba.slice(i, i + 2), 16) * a + 255 * (1 - a)).toString(16).padStart(2, '0'))
    .join('')}`;
}

describe('colours (AC 1, AC 8, AC 9)', () => {
  it('one source: mentor blue, student yellow-brown, teacher text; unknown grey; unloaded role normal text', () => {
    expect(roleColor).toEqual({ teacher: colors.text, mentor: MENTOR, student: STUDENT });
    expect(nameColor('mentor')).toBe(MENTOR);
    expect(nameColor('student')).toBe(STUDENT);
    expect(nameColor('teacher')).toBe(colors.text);
    expect(nameColor(undefined)).toBe(colors.text);
    expect(nameColor('mentor', true)).toBe(colors.muted);
    expect(STUDENT).not.toBe(colors.primary);
  });

  it('AC 8: at least 4.5:1 on white and on the light grey background', () => {
    for (const c of [MENTOR, STUDENT]) {
      expect(contrast(c, '#FFFFFF')).toBeGreaterThanOrEqual(4.5);
      expect(contrast(c, colors.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('AC 9: badges use the name colours on a light tint; the teacher on light grey', async () => {
    await render(
      <>
        <RoleBadge role="mentor" />
        <RoleBadge role="student" />
        <RoleBadge role="teacher" />
      </>,
    );
    expect(flat(screen.getByText('Mentor').props.style).color).toBe(MENTOR);
    expect(bgOf(screen.getByText('Mentor') as never)).toBe(`${MENTOR}1A`);
    expect(flat(screen.getByText('Student').props.style).color).toBe(STUDENT);
    expect(bgOf(screen.getByText('Student') as never)).toBe(`${STUDENT}14`);
    expect(flat(screen.getByText('Teacher').props.style).color).toBe(colors.text);
    expect(bgOf(screen.getByText('Teacher') as never)).toBe(colors.mutedSoft);
  });

  it('ARU-246: each badge text is at least 4.5:1 on its own background', async () => {
    await render(
      <>
        <RoleBadge role="mentor" />
        <RoleBadge role="student" />
        <RoleBadge role="teacher" />
      </>,
    );
    for (const label of ['Mentor', 'Student', 'Teacher']) {
      const text = screen.getByText(label);
      const bg = bgOf(text as never) as string;
      const solid = bg.length === 9 ? overWhite(bg) : bg;
      expect(contrast(flat(text.props.style).color as string, solid)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('components (AC 1, AC 2)', () => {
  it('PersonName: coloured, read with the role in lower case; unknown: grey, no role', async () => {
    await render(
      <>
        <PersonName testID="m" name="Mentor Max" role="mentor" style={{ fontSize: 15 }} />
        <PersonName testID="d" name="Deleted account" unknown />
      </>,
    );
    expect(flat(screen.getByTestId('m').props.style)).toMatchObject({ color: MENTOR, fontSize: 15 });
    expect(screen.getByTestId('m').props.accessibilityLabel).toBe('Mentor Max, mentor');
    expect(flat(screen.getByTestId('d').props.style).color).toBe(colors.muted);
    expect(screen.getByTestId('d').props.accessibilityLabel).toBe('Deleted account');
    expect(nameLabel('Tess', 'teacher', 'ru')).toBe('Tess, учитель');
    expect(nameLabel('Sam', 'student', 'ru')).toBe('Sam, студент');
  });

  it('PersonLine / TextWithName / OwnerLine colour only the name part', async () => {
    await render(
      <>
        <PersonLine testID="line" name="Student Sam" role="student" rest=" · 5 Nov 2026" />
        <TextWithName text={(n) => `Author: ${n}`} name="Mentor Max" role="mentor" />
        <OwnerLine name="Mentor Max" role="mentor" date="1 Nov 2026" />
      </>,
    );
    const line = screen.getByTestId('line');
    expect(line.props.accessibilityLabel).toBe('Student Sam, student · 5 Nov 2026');
    expect(flat(within(line).getByText('Student Sam').props.style).color).toBe(STUDENT);
    expect(screen.getByLabelText('Author: Mentor Max, mentor')).toBeTruthy();
    expect(flat(screen.getByTestId('owner-name').props.style).color).toBe(MENTOR);
    expect(screen.getByLabelText('Owner: Mentor Max, mentor · 1 Nov 2026')).toBeTruthy();
  });

  it('PersonRow puts the role right after the name in the row label', async () => {
    await render(<PersonRow index={0} count={1} testID="r" name="Mentor Nina" role="mentor" accessibilityLabel="Mentor Nina, @nina" />);
    expect(screen.getByLabelText('Mentor Nina, mentor, @nina')).toBeTruthy();
    expect(flat(screen.getByText('Mentor Nina').props.style).color).toBe(MENTOR);
  });
});

describe('AC 6: attendance has no "Mentor" line', () => {
  it('names are coloured instead', async () => {
    const meeting: Meeting = {
      id: 'P',
      courseId: 'A',
      startsAt: new Date(Date.now() - 3600_000).toISOString(),
      topic: '',
      status: 'scheduled',
      createdById: 'M',
      createdAt: new Date(Date.now() - 7200_000).toISOString(),
    };
    const marks: MeetingAttendance[] = [{ meetingId: 'P', userId: 'M2', markedAt: meeting.startsAt }];
    params.id = 'A';
    params.meetingId = 'P';
    setStore(fakeStore('T', { courseMembers: [member('A', 'S1'), member('A', 'M2')], meetings: [meeting], attendance: marks } as never));
    await render(<AttendanceScreen />);
    expect(screen.queryByText('Mentor')).toBeNull();
    expect(flat(within(screen.getByTestId('attendance-M2')).getByText('Mentor Mo').props.style).color).toBe(MENTOR);
    expect(flat(within(screen.getByTestId('attendance-S1')).getByText('Student Sam').props.style).color).toBe(STUDENT);
    delete params.meetingId;
  });
});
