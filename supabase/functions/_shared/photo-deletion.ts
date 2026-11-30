// ARU-112: the photo-deletion Edge Function's logic. Called once a day by a pg_cron job (migration 0053) with the
// secret in the x-cron-secret header. One run:
//   1. sets the deletion start date if it is still empty (start_photo_deletion(): today + 30 days, AC 1);
//   2. deletes leftover files from failed sends (unreferenced, older than 24 hours; every run, the first included, AC 7);
//   3. deletes the photos that are due (not on the first run, AC 1), file first and then the row (AC 2, AC 3);
// ARU-170: the 30-day and 7-day warnings are no longer sent from here: the app schedules them on the sender's phone as
// local reminders. The job records no photo_deletion_warnings rows and its response has no warning counts.
// ARU-192: steps 2 and 3 also run for homework PDFs (the homework-files bucket), when `pdfs` is given.
// ARU-220: every listed name is handed to Storage, whatever it looks like: remove() sends the names in the request
// body, so a name can't change the address of the request, and there is no path check here. How the two lists (oldest
// first, at most `max`) make progress:
//   - a removed leftover is gone from storage.objects, and a removed due file is marked, so neither is listed again;
//   - when a call fails, its names are tried again one at a time (up to MAX_SINGLE_RETRIES per list), so one name
//     Storage can't remove holds up only itself, not the other 99 of its call;
//   - names that still failed stay listed, oldest first. When the list came back full, it is asked for again that
//     many names longer (up to MAX_LIST_PASSES times) and only the names not tried yet are handled, so names that
//     can't be removed never use up the slots of the ones that can.
// No Deno-only imports: Supabase and Storage are passed in, so Jest can test it.

import { timingSafeEqual } from './timing-safe-equal.ts';

export type DuePhoto = { homework_id: string; photo_path: string };

export type PhotoDeletionDeps = {
  /** start_photo_deletion(): the start date and whether this call set it. */
  start: () => Promise<{ start_date: string; first_run: boolean }>;
  /** leftover_homework_photos(max). */
  leftovers: (max: number) => Promise<string[]>;
  /** due_homework_photos(max), most overdue first. */
  due: (max: number) => Promise<DuePhoto[]>;
  /**
   * Deletes these paths from the homework bucket. Resolves when Storage accepted the call (a file that was already
   * missing counts as deleted, AC 3); throws when the whole call failed.
   */
  remove: (paths: string[]) => Promise<void>;
  /** mark_homework_photos_removed(ids, paths): how many rows changed. */
  markRemoved: (photos: DuePhoto[]) => Promise<number>;
  /** ARU-192: the same steps for homework PDFs (leftover_homework_pdfs, due_homework_pdfs, the homework-files bucket,
   *  mark_homework_pdfs_removed). photo_path holds the PDF's path. */
  pdfs?: {
    leftovers: (max: number) => Promise<string[]>;
    due: (max: number) => Promise<DuePhoto[]>;
    remove: (paths: string[]) => Promise<void>;
    markRemoved: (pdfs: DuePhoto[]) => Promise<number>;
  };
  log?: (line: string) => void;
};

/** How many due photos one run handles (edge case: many due at once; the rest go next run, oldest first). */
export const MAX_PHOTOS_PER_RUN = 1000;
/** How many leftover files one run removes. */
export const MAX_LEFTOVERS_PER_RUN = 1000;
/** Paths per Storage remove call. */
export const REMOVE_CHUNK = 100;
/** ARU-220: after a failed call, how many names of one list are tried again one at a time in a run. */
export const MAX_SINGLE_RETRIES = 200;
/** ARU-220: how many times one list is asked for in a run (each time longer by the names that could not be removed). */
export const MAX_LIST_PASSES = 5;

/** What a run returns (and logs), so it can be checked from net._http_response (analysis note 4). */
export type PhotoDeletionReport = {
  start_date_set: boolean;
  start_date: string;
  deleted: number;
  failed: number;
  leftovers_deleted: number;
  leftovers_failed: number;
  /** ARU-192: only when the PDF steps ran. */
  pdfs_deleted?: number;
  pdfs_failed?: number;
  pdf_leftovers_deleted?: number;
  pdf_leftovers_failed?: number;
};

const chunks = <T>(items: T[], size: number) =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, i * size + size));

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * The function: 401 without the right secret (AC 9). A failure in one step is logged and the other steps still run,
 * except that nothing is deleted when the start date can't be read (500).
 */
export async function handlePhotoDeletionRequest(
  request: Request,
  secret: string,
  deps: PhotoDeletionDeps,
): Promise<Response> {
  if (request.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const given = request.headers.get('x-cron-secret') ?? '';
  if (!secret || !timingSafeEqual(given, secret)) return new Response('Unauthorized', { status: 401 });
  const log = (line: string) => deps.log?.(`photo-deletion: ${line}`);

  let start: { start_date: string; first_run: boolean };
  try {
    start = await deps.start();
  } catch (e) {
    log(`start date failed: ${message(e)}`);
    return json({ error: message(e) }, 500);
  }
  const report: PhotoDeletionReport = {
    start_date_set: start.first_run,
    start_date: start.start_date,
    deleted: 0,
    failed: 0,
    leftovers_deleted: 0,
    leftovers_failed: 0,
  };

  // AC 7 / AC 1-3, once for photos and (ARU-192) once for PDFs.
  const photos = await sweep(deps, start.first_run, 'photo', log);
  Object.assign(report, photos);
  if (deps.pdfs) {
    const pdfs = await sweep(deps.pdfs, start.first_run, 'pdf', log);
    report.pdfs_deleted = pdfs.deleted;
    report.pdfs_failed = pdfs.failed;
    report.pdf_leftovers_deleted = pdfs.leftovers_deleted;
    report.pdf_leftovers_failed = pdfs.leftovers_failed;
  }

  log(
    `start ${report.start_date}${report.start_date_set ? ' (set now)' : ''}, deleted ${report.deleted}, ` +
      `failed ${report.failed}, leftovers ${report.leftovers_deleted} (failed ${report.leftovers_failed})` +
      (deps.pdfs
        ? `, pdfs deleted ${report.pdfs_deleted} (failed ${report.pdfs_failed}), pdf leftovers ` +
          `${report.pdf_leftovers_deleted} (failed ${report.pdf_leftovers_failed})`
        : ''),
  );
  return json(report);
}

type SweepDeps = Pick<PhotoDeletionDeps, 'leftovers' | 'due' | 'remove' | 'markRemoved'>;

/**
 * ARU-220: removes every listed file (see the header for how the list makes progress). `removed` gets the items whose
 * file is gone, `failed` the ones Storage could not remove (once each: a name is never tried in two passes).
 */
async function removeListed<T>(o: {
  list: (max: number) => Promise<T[]>;
  max: number;
  pathOf: (item: T) => string;
  remove: (paths: string[]) => Promise<void>;
  removed: (items: T[]) => Promise<void> | void;
  failed: (items: T[], error: unknown) => void;
}): Promise<void> {
  const tried = new Set<string>();
  let singles = MAX_SINGLE_RETRIES;
  let stuck = 0;
  for (let pass = 0; pass < MAX_LIST_PASSES; pass++) {
    const asked = o.max + stuck;
    const listed = await o.list(asked);
    const fresh = listed.filter((item) => !tried.has(o.pathOf(item)));
    let stuckNow = 0;
    for (const part of chunks(fresh, REMOVE_CHUNK)) {
      for (const item of part) tried.add(o.pathOf(item));
      try {
        await o.remove(part.map(o.pathOf));
      } catch (e) {
        if (part.length === 1 || singles < part.length) {
          stuckNow += part.length;
          o.failed(part, e);
          continue;
        }
        // One at a time: the names Storage does remove are not held up by the one it doesn't.
        singles -= part.length;
        const gone: T[] = [];
        const kept: T[] = [];
        let last: unknown = e;
        for (const item of part) {
          try {
            await o.remove([o.pathOf(item)]);
            gone.push(item);
          } catch (e2) {
            kept.push(item);
            last = e2;
          }
        }
        if (kept.length) {
          stuckNow += kept.length;
          o.failed(kept, last);
        }
        if (gone.length) await o.removed(gone);
        continue;
      }
      await o.removed(part);
    }
    stuck += stuckNow;
    // Nothing failed, or the list held everything there is: done. Otherwise ask past the names that are stuck.
    if (!stuckNow || listed.length < asked) break;
  }
}

/** One kind of file: leftovers on every run (AC 7), then the due files, never on the first run (AC 1-3). File first;
 *  a failed call keeps the paths for the next run. A failure in one step is logged and the next step still runs. */
async function sweep(deps: SweepDeps, firstRun: boolean, what: 'photo' | 'pdf', log: (line: string) => void) {
  const out = { deleted: 0, failed: 0, leftovers_deleted: 0, leftovers_failed: 0 };
  const prefix = what === 'pdf' ? 'pdf ' : '';
  try {
    await removeListed<string>({
      list: deps.leftovers,
      max: MAX_LEFTOVERS_PER_RUN,
      pathOf: (p) => p,
      remove: deps.remove,
      removed: (part) => {
        out.leftovers_deleted += part.length;
      },
      failed: (part, e) => {
        out.leftovers_failed += part.length;
        log(`${prefix}leftover delete failed for ${part.length} file(s): ${message(e)}`);
      },
    });
  } catch (e) {
    log(`${prefix}leftover list failed: ${message(e)}`);
  }

  if (!firstRun) {
    try {
      await removeListed<DuePhoto>({
        list: deps.due,
        max: MAX_PHOTOS_PER_RUN,
        pathOf: (p) => p.photo_path,
        remove: deps.remove,
        removed: async (part) => {
          try {
            out.deleted += await deps.markRemoved(part);
          } catch (e) {
            // The files are gone but the rows still point at them: next run lists them again, and deleting a missing
            // file succeeds, so they are marked then (AC 3).
            out.failed += part.length;
            log(`marking ${part.length} ${what}(s) removed failed: ${message(e)}`);
          }
        },
        failed: (part, e) => {
          out.failed += part.length;
          log(`${what} delete failed for ${part.length} ${what}(s): ${message(e)}`);
        },
      });
    } catch (e) {
      log(`${prefix}due list failed: ${message(e)}`);
    }
  }
  return out;
}
