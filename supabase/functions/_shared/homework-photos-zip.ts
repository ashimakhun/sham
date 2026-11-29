// ARU-107 (part a): "Download my photos". The homework-photos-zip Edge Function has two entrances:
//   POST (the app, "Authorization: Bearer <user jwt>", body {"courseId"?, "part"?}): picks the caller's own stored
//       homework photos (homework_photos_for_zip(), migration 0050), at most PHOTO_ZIP_MAX of them, and returns a
//       one-time link valid for LINK_SECONDS: {"url", "expiresAt", "count"}. Only a hash of the token is stored.
//   GET  ?token=… (the link, opened by the browser or the system viewer, which can't send an auth header): uses the
//       link once and streams sham-homework-photos-<date>.zip. HEAD requests (prefetches, Quick Look probes) answer
//       without using the link. A used, expired or unknown link answers 410 with no files.
// Only the token's user is ever served: the body can't name another user, and the GET re-reads that user's photos, so
// homework they can no longer read is left out (AC 7). Nothing is deleted or changed (AC 10).
// ARU-192: the user's homework PDFs come too. A part holds at most 50 files and 50 MB of PDFs (ARU-212; splitZipParts(),
// shared with the app). The GET streams the ZIP (zipStream()): the next file is downloaded only after the previous one
// was handed to the response, and `download` holds a file's bytes once (ARU-212, storage-download.ts). The GET serves
// the link's stored paths and doesn't split again, so a link made for a bigger part still downloads all its files.
// No Deno-only imports, so Jest can test it.

import { PHOTO_ZIP_MAX, splitZipParts } from './zip-parts.ts';
import { zipStream } from './zip-stream.ts';

/** At most this many files in one ZIP (AC 6); ARU-192: and at most PDF_ZIP_MAX_BYTES of PDFs (zip-parts.ts). */
export { PDF_ZIP_MAX_BYTES, PHOTO_ZIP_MAX, splitZipParts } from './zip-parts.ts';
/** A link works once, within this many seconds (AC 5). */
export const LINK_SECONDS = 60;

export const LINK_EXPIRED = 'This download link has expired or was already used. Tap Download again in Sham.';

/** A row of homework_photos_for_zip(user). */
export type ZipPhoto = {
  homework_id: string;
  photo_path: string;
  course_id: string;
  course_title: string;
  homework_title: string;
  assignment_title: string | null;
  sent_at: string;
  /** ARU-191 (0081): the photo's place in its homework (1-based) and how many photos the homework has. */
  position?: number;
  photo_count?: number;
  /** ARU-192 (0084): 'photo' or 'pdf' (missing before 0084: a photo) and the stored size in bytes. */
  kind?: 'photo' | 'pdf' | null;
  size?: number | null;
};

export type PhotoZipDeps = {
  /** The user the access token belongs to; null for a bad or expired token. Throws on other errors. */
  userFromToken: (jwt: string) => Promise<{ id: string } | null>;
  /** homework_photos_for_zip(user): empty for waiting, declined or unknown users. Throws on a database error. */
  photosFor: (userId: string) => Promise<ZipPhoto[]>;
  /** Stores a new link (its token hash). Throws on failure. */
  saveLink: (link: {
    tokenHash: string;
    userId: string;
    homeworkIds: string[];
    /** ARU-191: the exact photos (a homework's photos may be split over two parts). */
    photoPaths: string[];
    expiresAt: string;
  }) => Promise<void>;
  /** claim_photo_zip_link(hash): the link's user, homework and photos if it is unused and unexpired (and marks it
   *  used). photoPaths is null for a link made before ARU-191. */
  claimLink: (tokenHash: string) => Promise<{ userId: string; homeworkIds: string[]; photoPaths?: string[] | null } | null>;
  /** The file's bytes, or null when the file is gone. Throws on other errors. ARU-192: `kind` says the bucket
   *  ('pdf' = homework-files, otherwise homework). ARU-212: `size` is a PDF's stored size in bytes (null for a photo),
   *  for a download that can't tell the size itself; the bytes are held once (no Blob and then a copy). */
  download: (path: string, kind?: 'photo' | 'pdf', size?: number | null) => Promise<Uint8Array | null>;
  /** Builds the whole ZIP in memory (tests). Without it the ZIP is streamed with zipStream() (ARU-192 AC 9). */
  zip?: (files: { name: string; data: Uint8Array }[]) => Uint8Array;
  /** A new random token (URL-safe) and its hash. */
  newToken: () => string;
  hash: (token: string) => Promise<string>;
  /** This function's public URL, e.g. https://<ref>.supabase.co/functions/v1/homework-photos-zip. */
  functionUrl: string;
  now?: () => Date;
  log?: (line: string) => void;
};

export const CORS_HEADERS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
};

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...CORS_HEADERS } });

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The UTC calendar date, YYYY-MM-DD. */
export const utcDay = (d: Date) => d.toISOString().slice(0, 10);

/** Characters files can't have on Windows, macOS, iOS or Android, and control characters, become spaces. */
export function safeName(s: string) {
  const clean = s
    .replace(/[/\\:*?"<>|\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .trim();
  return clean.slice(0, 80).trim();
}

/** AC 5: "<Course> - <Assignment> - <YYYY-MM-DD>.jpg" (the day it was sent, UTC; the homework title without an
 *  assignment), with " (2)", " (3)" for repeats, in the order given. ARU-191 AC 10: a homework with several photos
 *  numbers them after that name ("… 1.jpg", "… 2.jpg"), so they sort together; a repeat is counted per homework. */
export function zipFileNames(photos: ZipPhoto[]): string[] {
  const used = new Map<string, number>();
  const baseOf = new Map<string, string>();
  return photos.map((p) => {
    let base = baseOf.get(p.homework_id);
    if (base === undefined) {
      const course = safeName(p.course_title) || 'Course';
      const what = safeName(p.assignment_title ?? '') || safeName(p.homework_title) || 'Homework';
      const plain = `${course} - ${what} - ${utcDay(new Date(p.sent_at))}`;
      const key = plain.toLowerCase();
      const n = (used.get(key) ?? 0) + 1;
      used.set(key, n);
      base = n === 1 ? plain : `${plain} (${n})`;
      baseOf.set(p.homework_id, base);
    }
    if (p.kind === 'pdf') return `${base}.pdf`;
    return (p.photo_count ?? 1) > 1 ? `${base} ${p.position ?? 1}.jpg` : `${base}.jpg`;
  });
}

/** AC 5–6: the files one request asks for. Without a course: all of them, if they fit in one part. With a course:
 *  that course's part `part` (1-based), split by splitZipParts() (ARU-192: at most PHOTO_ZIP_MAX files and
 *  PDF_ZIP_MAX_BYTES of PDFs each). Null for a part or set that doesn't fit. */
export function pickPhotos(photos: ZipPhoto[], courseId?: string | null, part = 1): ZipPhoto[] | null {
  if (!courseId) return splitZipParts(photos).length <= 1 ? photos : null;
  const inCourse = photos.filter((p) => p.course_id === courseId);
  if (!Number.isInteger(part) || part < 1) return null;
  return splitZipParts(inCourse)[part - 1] ?? null;
}

async function createLink(request: Request, deps: PhotoZipDeps): Promise<Response> {
  const jwt = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!jwt) return json({ error: 'Not signed in.' }, 401);
  let body: { courseId?: unknown; part?: unknown } = {};
  try {
    const text = await request.text();
    body = text ? JSON.parse(text) : {};
  } catch {
    return json({ error: 'Bad request.' }, 400);
  }
  if (body.courseId != null && typeof body.courseId !== 'string') return json({ error: 'Bad request.' }, 400);
  if (body.part != null && typeof body.part !== 'number') return json({ error: 'Bad request.' }, 400);

  try {
    const user = await deps.userFromToken(jwt);
    if (!user) return json({ error: 'Not signed in.' }, 401);
    // Approved accounts only; only the caller's own photos (homework_photos_for_zip).
    const photos = await deps.photosFor(user.id);
    if (!photos.length) return json({ error: 'No photos to download.' }, 404);
    const chosen = pickPhotos(photos, body.courseId as string | undefined, (body.part as number | undefined) ?? 1);
    if (!chosen) {
      return body.courseId
        ? json({ error: 'No photos to download.' }, 404)
        : json({ error: 'Too many photos for one ZIP: download them by course.', code: 'by_course' }, 409);
    }
    const token = deps.newToken();
    const now = (deps.now ?? (() => new Date()))();
    const expiresAt = new Date(now.getTime() + LINK_SECONDS * 1000).toISOString();
    await deps.saveLink({
      tokenHash: await deps.hash(token),
      userId: user.id,
      homeworkIds: [...new Set(chosen.map((p) => p.homework_id))],
      photoPaths: chosen.map((p) => p.photo_path),
      expiresAt,
    });
    deps.log?.(`link for ${user.id}: ${chosen.length} photo(s)`);
    return json({ url: `${deps.functionUrl}?token=${encodeURIComponent(token)}`, expiresAt, count: chosen.length }, 200);
  } catch (e) {
    deps.log?.(`link failed: ${message(e)}`);
    return json({ error: "Couldn't prepare your photos." }, 500);
  }
}

async function serveZip(request: Request, deps: PhotoZipDeps): Promise<Response> {
  const token = new URL(request.url).searchParams.get('token') ?? '';
  const now = (deps.now ?? (() => new Date()))();
  const fileName = `sham-homework-photos-${utcDay(now)}.zip`;
  const zipHeaders = {
    'content-type': 'application/zip',
    'content-disposition': `attachment; filename="${fileName}"`,
    'cache-control': 'no-store',
    ...CORS_HEADERS,
  };
  const gone = () =>
    new Response(request.method === 'HEAD' ? null : LINK_EXPIRED, {
      status: 410,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...CORS_HEADERS },
    });
  if (!token) return gone();
  // A probe (prefetch, Quick Look) must not use the link up.
  if (request.method === 'HEAD') return new Response(null, { status: 200, headers: zipHeaders });

  try {
    const link = await deps.claimLink(await deps.hash(token));
    if (!link) return gone();
    // Re-read the user's photos now: anything they can no longer read, or that is gone, is left out. ARU-191: by the
    // link's exact photos (a link made before it: by homework). A photo's number is its position in its homework, so a
    // homework split over two parts numbers its photos the same way in both.
    const wantedPaths = link.photoPaths ? new Set(link.photoPaths) : null;
    const wanted = new Set(link.homeworkIds);
    const photos = (await deps.photosFor(link.userId)).filter((p) =>
      wantedPaths ? wantedPaths.has(p.photo_path) : wanted.has(p.homework_id),
    );
    const names = zipFileNames(photos);
    const fetchFile = (i: number) =>
      photos[i].kind === 'pdf'
        ? deps.download(photos[i].photo_path, 'pdf', Number(photos[i].size) > 0 ? Number(photos[i].size) : null)
        : deps.download(photos[i].photo_path, 'photo', null);
    if (deps.zip) {
      const files: { name: string; data: Uint8Array }[] = [];
      for (let i = 0; i < photos.length; i++) {
        const data = await fetchFile(i);
        if (data) files.push({ name: names[i], data });
      }
      if (!files.length) return gone();
      const zip = deps.zip(files);
      deps.log?.(`zip for ${link.userId}: ${files.length} file(s), ${zip.byteLength} bytes`);
      return new Response(zip, { status: 200, headers: { ...zipHeaders, 'content-length': String(zip.byteLength) } });
    }
    // ARU-192 AC 9: streamed. The first file that still exists is read before answering, so a link whose files are
    // all gone still answers 410; then each next file is downloaded only after the previous one was handed over.
    let i = 0;
    let first: { name: string; data: Uint8Array } | null = null;
    while (!first && i < photos.length) {
      const data = await fetchFile(i);
      if (data) first = { name: names[i], data };
      i++;
    }
    if (!first) return gone();
    const userId = link.userId;
    const log = deps.log;
    async function* files() {
      let n = 1;
      yield first!;
      first = null;
      for (; i < photos.length; i++) {
        const data = await fetchFile(i);
        if (data) {
          n++;
          yield { name: names[i], data };
        }
      }
      log?.(`zip for ${userId}: ${n} file(s), streamed`);
    }
    // No content-length: the size is known only at the end.
    return new Response(zipStream(files(), now), { status: 200, headers: zipHeaders });
  } catch (e) {
    deps.log?.(`zip failed: ${message(e)}`);
    return new Response("Couldn't prepare your photos. Try again in Sham.", {
      status: 500,
      headers: { 'content-type': 'text/plain; charset=utf-8', ...CORS_HEADERS },
    });
  }
}

/** The function: OPTIONS (CORS), POST (make a link), GET / HEAD (serve a link). */
export async function handlePhotoZipRequest(request: Request, deps: PhotoZipDeps): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method === 'POST') return createLink(request, deps);
  if (request.method === 'GET' || request.method === 'HEAD') return serveZip(request, deps);
  return json({ error: 'Method not allowed' }, 405);
}
