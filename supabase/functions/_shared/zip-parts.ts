// ARU-192 AC 9: how a user's homework files are split into ZIP parts. One function, used by the app (Download by
// course, and whether one ZIP holds everything) and by the homework-photos-zip Edge Function (POST and GET), so a part
// always holds the same files. No imports, so both the app and Deno can load it.

/** At most this many files (photos and PDFs) in one ZIP part (ARU-107 AC 6). */
export const PHOTO_ZIP_MAX = 50;
/**
 * At most this many bytes of PDFs in one ZIP part (photos don't count): 50 MB (ARU-212; it was 100 MB). A PDF is at
 * most 25 MB, so a part always holds at least one, and two 25 MB PDFs (exactly 50 MB) fit together.
 */
export const PDF_ZIP_MAX_BYTES = 50 * 1024 * 1024;

/** A file as the split sees it: its kind ('pdf' or a photo) and, for a PDF, its stored size in bytes. */
export type ZipPartFile = { kind?: string | null; size?: number | null };

const pdfBytes = (f: ZipPartFile) => (f.kind === 'pdf' ? Math.max(0, Number(f.size) || 0) : 0);

/**
 * The files in their given order, cut into parts: a part closes when the next file would make it hold more than
 * PHOTO_ZIP_MAX files or more than PDF_ZIP_MAX_BYTES of PDFs. A part always takes at least one file. Photo-only lists
 * split exactly as before (50 per part).
 */
export function splitZipParts<T extends ZipPartFile>(files: T[]): T[][] {
  const parts: T[][] = [];
  let part: T[] = [];
  let bytes = 0;
  for (const f of files) {
    const size = pdfBytes(f);
    if (part.length && (part.length >= PHOTO_ZIP_MAX || bytes + size > PDF_ZIP_MAX_BYTES)) {
      parts.push(part);
      part = [];
      bytes = 0;
    }
    part.push(f);
    bytes += size;
  }
  if (part.length) parts.push(part);
  return parts;
}
