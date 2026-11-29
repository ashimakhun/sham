// ARU-107 (part a): the 6-month rule for homework photos. Nothing is deleted yet (ARU-112 is the daily job); the app
// shows each photo's deletion date, warns 30 days before and lets the sender download their photos as a ZIP.
import { currentLanguage, formatDateIn, type Language, translate } from '@/i18n';

import { splitZipParts } from '../../supabase/functions/_shared/zip-parts';
import { storedPhotos } from './photo';
import type { Homework, HomeworkPdf } from './types';

export const PHOTO_RULE = 'Photos are kept for 6 months after the homework is checked, then deleted.';
/** ARU-112 AC 6: the English text shown in place of a removed photo (the screen reads catalog homework.photoRemoved). */
export const PHOTO_REMOVED = 'Photo removed 6 months after checking';
export const PHOTOS_ZIP_ERROR = "Couldn't prepare your photos. Check your connection and try again.";
/** At most this many files in one ZIP (the server's PHOTO_ZIP_MAX); more opens Download by course (AC 6). ARU-192:
 *  shared with the Edge Function, with the 50 MB PDF budget (ARU-212), in supabase/functions/_shared/zip-parts.ts. */
export { PDF_ZIP_MAX_BYTES, PHOTO_ZIP_MAX, splitZipParts } from '../../supabase/functions/_shared/zip-parts';
/** The banner shows photos whose deletion date is at most this many days away (AC 4). */
export const WARNING_DAYS = 30;

/** The UTC calendar date of an instant, YYYY-MM-DD. */
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** YYYY-MM-DD plus `months` calendar months; a day the month doesn't have becomes its last day (31 Aug → 28/29 Feb),
 *  as Postgres's `date + interval 'n months'`. */
export function addMonths(day: string, months: number) {
  const [y, m, d] = day.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  return utcDay(new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), Math.min(d, last))));
}

export function addDays(day: string, days: number) {
  return utcDay(new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000));
}

/**
 * AC 3, the same rule as photo_deletion_date() in migration 0050: the UTC date of the check + 6 months, never before
 * the deletion start date. Null while the start date is empty (AC 2) or for homework that isn't checked.
 */
export function photoDeletionDate(checkedAt: string | undefined, start: string | null | undefined): string | null {
  if (!checkedAt || !start) return null;
  const date = addMonths(utcDay(new Date(checkedAt)), 6);
  return date < start ? start : date;
}

/** A UTC date (YYYY-MM-DD) in the app's language (ARU-109), unchanged by the device's time zone: "12 May 2027". */
export function formatUtcDate(day: string, lang: Language = currentLanguage()) {
  return formatDateIn(lang, `${day}T00:00:00Z`, 'UTC');
}

/** Homework the user sent with at least one photo still stored (a missing file has no signed URL). */
export function storedOwnPhotos(homework: Homework[], userId: string | undefined) {
  return homework.filter((h) => !!userId && h.studentId === userId && storedPhotos(h).length > 0);
}

/** ARU-192: the homework's PDF while it is stored (a missing file has no signed URL). */
export function storedPdf(h: Pick<Homework, 'pdf'>): HomeworkPdf | undefined {
  return h.pdf?.url ? h.pdf : undefined;
}

/** ARU-192: homework the user sent with a stored photo or a stored PDF. */
export function storedOwnFiles(homework: Homework[], userId: string | undefined) {
  return homework.filter((h) => !!userId && h.studentId === userId && (storedPhotos(h).length > 0 || !!storedPdf(h)));
}

/** ARU-192: whether any of these homework has a stored PDF (the ZIP texts then say "photos and files"). */
export const hasStoredPdf = (homework: Homework[]) => homework.some((h) => !!storedPdf(h));

/** A stored file as the ZIP split sees it (zip-parts.ts). */
export type ZipFile = { homeworkId: string; courseId?: string; kind: 'photo' | 'pdf'; size?: number };

/** ARU-192 AC 9: the stored files of these homework in the order the server zips them (homework_photos_for_zip():
 *  sent first, then by id; a homework's photos in order). */
export function zipFiles(homework: Homework[]): ZipFile[] {
  return [...homework]
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .flatMap((h): ZipFile[] => {
      const pdf = storedPdf(h);
      if (pdf) return [{ homeworkId: h.id, courseId: h.courseId, kind: 'pdf', size: pdf.size }];
      return storedPhotos(h).map(() => ({ homeworkId: h.id, courseId: h.courseId, kind: 'photo' }));
    });
}

/** ARU-192 AC 9: "Download my photos" makes one ZIP when every stored file fits in one part. */
export const fitsOneZip = (homework: Homework[]) => splitZipParts(zipFiles(homework)).length <= 1;

/** ARU-191: how many stored photos these homework have (a homework can have up to 10). */
export function storedPhotoCount(homework: Homework[]) {
  return homework.reduce((n, h) => n + storedPhotos(h).length, 0);
}

/**
 * AC 4: the user's stored files with a deletion date within WARNING_DAYS, and the earliest date; null when none.
 * Photos only: `count` is the number of photos (ARU-191). ARU-192 AC 8: when a counted homework has a PDF, `count` is
 * the number of homework (each once) and `files` is true.
 */
export function deletionWarning(
  homework: Homework[],
  userId: string | undefined,
  start: string | null | undefined,
  now: Date = new Date(),
): { count: number; date: string; files?: true } | null {
  const limit = addDays(utcDay(now), WARNING_DAYS);
  const due = storedOwnFiles(homework, userId)
    .filter((h) => h.status === 'checked')
    .map((h) => ({ h, date: photoDeletionDate(h.checkedAt, start) }))
    .filter((d): d is { h: Homework; date: string } => !!d.date && d.date <= limit);
  if (!due.length) return null;
  const date = due.map((d) => d.date).sort()[0];
  if (due.some((d) => !!storedPdf(d.h))) return { count: due.length, date, files: true };
  // ARU-191: every stored photo counts (the text says "N photos"); a homework's photos share its date.
  return { count: due.reduce((n, d) => n + storedPhotos(d.h).length, 0), date };
}

export function deletionWarningText(
  { count, date, files }: { count: number; date: string; files?: boolean },
  lang: Language = currentLanguage(),
) {
  return translate(lang, files ? 'homework.fileDeletionWarning' : 'homework.photoDeletionWarning', {
    count,
    date: formatUtcDate(date, lang),
  });
}

/** One Download by course entry. ARU-192: `pdf` is true when the part holds a PDF (its count then says "files"). */
export type ZipEntry = {
  key: string;
  courseId: string;
  title: string;
  part: number;
  parts: number;
  count: number;
  pdf?: true;
};

/** AC 6: one entry per course with stored files, a course that doesn't fit one ZIP in parts (split as the server does,
 *  ARU-192 / ARU-212: at most 50 files and 50 MB of PDFs each); sorted by course title. */
export function zipEntries(photos: Homework[], courseTitle: (courseId: string) => string | undefined): ZipEntry[] {
  const byCourse = new Map<string, ZipFile[]>();
  for (const f of zipFiles(photos)) if (f.courseId) byCourse.set(f.courseId, [...(byCourse.get(f.courseId) ?? []), f]);
  return [...byCourse]
    .map(([courseId, files]) => ({
      courseId,
      files,
      title: courseTitle(courseId) ?? translate(currentLanguage(), 'homework.photosCourseFallback'),
    }))
    .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.courseId.localeCompare(b.courseId))
    .flatMap(({ courseId, files, title }) => {
      const parts = splitZipParts(files);
      return parts.map((part, i): ZipEntry => ({
        key: `${courseId}:${i + 1}`,
        courseId,
        title,
        part: i + 1,
        parts: parts.length,
        count: part.length,
        ...(part.some((f) => f.kind === 'pdf') ? { pdf: true as const } : {}),
      }));
    });
}
