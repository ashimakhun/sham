// ARU-216: the one check for a Storage object path that came from the database (or anywhere else), used before a
// Storage request whose ADDRESS is built from that path with the service key: the ZIP download (storage-download.ts).
// A path that could make the request go somewhere else is refused: the caller leaves that file out and logs the
// refusal (the reason only, never a key or the path).
// ARU-220: the check is NOT used before storage.remove() (photo-deletion.ts, delete-account.ts). remove() sends the
// names in the request body ({"prefixes": [...]} to /storage/v1/object/<bucket>), so a name can't change the address,
// and skipping a name there left the file in Storage. Those two remove every listed name.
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

export function refusalLine(bucket: string, problem: string): string {
  return `storage path refused (${bucket}): ${problem}`;
}
