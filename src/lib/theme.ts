import { currentLanguage, formatDateIn, formatDateTimeIn } from '@/i18n';

import type { Role } from './types';

export const colors = {
  bg: '#F6F7FB',
  card: '#FFFFFF',
  text: '#1B1E28',
  muted: '#6B7280',
  border: '#E5E7EB',
  /** ARU-225: theme text and icons on white or on a soft fill (dark amber; yellow text would be unreadable). */
  primary: '#7A5B00',
  /** ARU-225: the yellow fill of filled controls (main button, unread counters, chat Send). */
  primaryFill: '#FFD34D',
  /** ARU-225: text and icons on `primaryFill`. Never white on yellow. */
  onPrimary: '#1B1E28',
  /** ARU-225: pale yellow soft fill (second button, own chat bubble, selected chips, "Scheduled" badge). */
  primarySoft: '#FFF6D1',
  /** ARU-225: deeper yellow for the switch ON track (and rating stars, see `star`). */
  accent: '#F2B705',
  /** ARU-225: the gold line of the sign-in candle logo. */
  logo: '#C28F00',
  success: '#059669',
  successSoft: '#ECFDF5',
  warning: '#B45309',
  warningSoft: '#FFFBEB',
  /** ARU-225: warning text and icons (brick). */
  danger: '#A8401C',
  /** ARU-225: peach soft fill behind warning text and icons. */
  dangerSoft: '#FBE9DD',
  /** ARU-225: thin warning borders (homework card due today / overdue, photo-deletion banner). */
  dangerBorder: '#C8643C',
  /** Light grey behind muted badges (Hidden, Exempt). */
  mutedSoft: '#F3F4F6',
  /** ARU-123, ARU-225: rating stars (filled, review stars and summaries) use the deeper yellow. */
  star: '#F2B705',
  /** ARU-123, ARU-225: unselected stars in the rating form. */
  starEmpty: '#E5E7EB',
};

export const roleLabel: Record<Role, string> = {
  teacher: 'Teacher',
  mentor: 'Mentor',
  student: 'Student',
};

/**
 * ARU-236: the colour of a person's name and of their role badge (one source, so the two always match). Mentor dark
 * blue, student dark yellow-brown (a little off the theme colour, so a name never looks like a link), the teacher in
 * the normal text colour. Both colours are at least 4.5:1 on white and on `bg`.
 */
export const roleColor: Record<Role, string> = {
  teacher: colors.text,
  mentor: '#1E3A8A',
  student: '#8B6914',
};

/** A date in the app's language (ARU-109 AC 5): "12 May 2026" / "12 мая 2026", whatever the phone's locale. */
export function formatDate(iso: string) {
  return formatDateIn(currentLanguage(), iso);
}

/** Date and time (device time zone), e.g. for chat messages where several share a day: "12 May 2026, 14:05". */
export function formatDateTime(iso: string) {
  return formatDateTimeIn(currentLanguage(), iso);
}
