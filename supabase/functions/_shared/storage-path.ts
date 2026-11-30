// ARU-216: the one check for a Storage object path that came from the database (or anywhere else), used before ANY
// Storage request that is made with the service key: the ZIP download (storage-download.ts), the daily deletion job
// (photo-deletion.ts) and account / workspace deletion (delete-account.ts). A path that could make the request go
// somewhere else is refused: the caller skips that file and logs the refusal (the reason only, never a key).
// No imports, so Jest can test it.

export type StoragePathProblem =
  | 'not a text'
  | 'empty'
  | 'leading slash'
  | 'backslash'
  | 'control character'
  | 'encoded dot, slash or backslash'
  | 'empty part'
  | 'dot part';

/**
 * Why the path is refused, or null for a path that is safe to put in a Storage address. Refused: no text or an empty
 * one; a leading '/'; a backslash (URL parsing reads it as '/'); a control character (URL parsing drops tab, CR and
 * LF, so 'a/.\n./b' would become 'a/../b'); '%2e', '%2f' or '%5c' in any letter case (a proxy or server that decodes
 * them once more would see a dot, a slash or a backslash); an empty part (double or trailing slash); a '.' or '..'
 * part. Dots inside a name ('1.jpg', '..a', '...') and any other text (Cyrillic, spaces) are fine.
 */
export function storagePathProblem(path: unknown): StoragePathProblem | null {
  if (typeof path !== 'string') return 'not a text';
  if (path === '') return 'empty';
  if (path.startsWith('/')) return 'leading slash';
  if (path.includes('\\')) return 'backslash';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(path)) return 'control character';
  if (/%(?:2e|2f|5c)/i.test(path)) return 'encoded dot, slash or backslash';
  for (const part of path.split('/')) {
    if (part === '') return 'empty part';
    if (part === '.' || part === '..') return 'dot part';
  }
  return null;
}

export function isSafeObjectPath(path: unknown): path is string {
  return storagePathProblem(path) === null;
}

/**
 * Splits paths into the safe ones and the refused ones, and logs one line per refused path: the bucket and the
 * reason. The path itself is not logged (it is someone's text and may hold line breaks).
 */
export function safeObjectPaths<T>(
  items: T[],
  pathOf: (item: T) => unknown,
  bucket: string,
  log?: (line: string) => void,
): { safe: T[]; refused: T[] } {
  const safe: T[] = [];
  const refused: T[] = [];
  for (const item of items) {
    const problem = storagePathProblem(pathOf(item));
    if (problem === null) {
      safe.push(item);
    } else {
      refused.push(item);
      log?.(refusalLine(bucket, problem));
    }
  }
  return { safe, refused };
}

export function refusalLine(bucket: string, problem: string): string {
  return `storage path refused (${bucket}): ${problem}`;
}
