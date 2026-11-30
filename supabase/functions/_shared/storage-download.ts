// ARU-212 (ARU-192 AC 9, Memory): a storage object read so that its bytes are held once. The response body is read
// chunk by chunk straight into one buffer of the file's size (content-length, or the size the caller knows). There is
// no Blob followed by an arrayBuffer() copy, which held a 25 MB PDF two to three times. Only a local import, so Jest
// can test it; homework-photos-zip/index.ts wires it to Supabase Storage.
// ARU-216: no request is made for a path that could leave its bucket (./storage-path.ts).
// ARU-221: a redirect is never followed. The request is made with redirect: 'manual' and any 3xx answer is an error
// for that file, like any other answer that isn't "not found" (the ZIP is cut off): the service key goes only to the
// address that was checked.
import { isSafeObjectPath, refusalLine, storagePathProblem } from './storage-path.ts';

export { isSafeObjectPath };

type Body = ReadableStream<Uint8Array> | null | undefined;

/**
 * The body's bytes. With a known size: one buffer of that size, filled as the chunks arrive. A body that turns out
 * longer than the size given (it shouldn't) is still returned whole, and a shorter one is returned at its real
 * length. Without a size: the chunks are collected and joined once.
 */
export async function readBody(body: Body, size?: number | null): Promise<Uint8Array> {
  if (!body) return new Uint8Array(0);
  const reader = body.getReader();
  const known = typeof size === 'number' && Number.isFinite(size) && size >= 0 ? Math.floor(size) : null;
  let out = known === null ? null : new Uint8Array(known);
  let at = 0;
  // Chunks that have no place in `out`: all of them when the size isn't known, or those past the size given.
  const extra: Uint8Array[] = [];
  let extraBytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.byteLength) continue;
    let chunk = value;
    if (out && at < out.byteLength) {
      const room = out.byteLength - at;
      const head = chunk.byteLength <= room ? chunk : chunk.subarray(0, room);
      out.set(head, at);
      at += head.byteLength;
      if (head.byteLength === chunk.byteLength) continue;
      chunk = chunk.subarray(room);
    }
    extra.push(chunk);
    extraBytes += chunk.byteLength;
  }
  if (out && !extraBytes) return at === out.byteLength ? out : out.subarray(0, at);
  const all = new Uint8Array(at + extraBytes);
  if (out) all.set(out.subarray(0, at), 0);
  out = null;
  let pos = at;
  for (const chunk of extra) {
    all.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return all;
}

export type StorageDownloadDeps = {
  /** The project URL, e.g. https://xyz.supabase.co. */
  baseUrl: string;
  /** The service role key (the function reads only paths it took from the database for the link's user). */
  key: string;
  /** ARU-221: `redirect: 'manual'` must reach the real fetch, so a 3xx comes back here instead of being followed. */
  fetch: (url: string, init: { headers: Record<string, string>; redirect: 'manual' }) => Promise<Response>;
  /** ARU-216: a refused path is logged here (bucket and reason; never the key or the path). */
  log?: (line: string) => void;
};

/** content-length as a number, or null when it is missing or the body is encoded (then it isn't the file's size). */
function lengthOf(response: Response): number | null {
  if (response.headers.get('content-encoding')) return null;
  const raw = response.headers.get('content-length');
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  return Number(raw);
}

/**
 * ARU-216, second guard: the address exactly as fetch will send it (new URL resolves dot parts, backslashes and
 * dropped characters the same way) is on the project's own origin and its path starts with exactly `prefix`
 * ('/storage/v1/object/<bucket>/'), with something after it.
 */
export function sendsInside(url: string, origin: string, prefix: string): boolean {
  try {
    const sent = new URL(url);
    if (sent.origin !== origin || sent.username || sent.password) return false;
    return sent.pathname.startsWith(prefix) && sent.pathname.length > prefix.length;
  } catch {
    return false;
  }
}

/**
 * One object of a private bucket, authenticated with the service key: its bytes held once (readBody), null when it
 * isn't there (the ZIP leaves that file out), and an error for anything else (the ZIP is cut off), as before.
 * ARU-221: a redirect (any 3xx, or an answer that says it was redirected or came from another address) is one of
 * those errors. It is not followed, its body is not read and its location is not put in the error.
 * `size` is used only when the response has no usable content-length (a PDF's stored size).
 */
export async function downloadObject(
  deps: StorageDownloadDeps,
  bucket: string,
  path: string,
  size?: number | null,
): Promise<Uint8Array | null> {
  // ARU-216: a path that could leave the object (storage-path.ts: a '.' or '..' part, an empty part, a leading slash,
  // a backslash, a control character, an encoded dot or slash) is never asked for; the ZIP leaves that file out.
  // fetch would resolve the dots and send the service key to another address.
  const problem = storagePathProblem(path) ?? (storagePathProblem(bucket) || bucket.includes('/') ? 'bucket' : null);
  if (problem) {
    deps.log?.(refusalLine(bucket, problem));
    return null;
  }
  let origin: string;
  try {
    origin = new URL(deps.baseUrl).origin;
  } catch {
    deps.log?.(refusalLine(bucket, 'project address'));
    return null;
  }
  const object = path.split('/').map(encodeURIComponent).join('/');
  const prefix = `/storage/v1/object/${encodeURIComponent(bucket)}/`;
  const url = `${origin}${prefix}${object}`;
  // Second guard: the address as fetch will send it must still be inside the bucket, on the project's origin.
  if (!sendsInside(url, origin, prefix)) {
    deps.log?.(refusalLine(bucket, 'address outside the bucket'));
    return null;
  }
  const response = await deps.fetch(url, {
    headers: { authorization: `Bearer ${deps.key}`, apikey: deps.key },
    redirect: 'manual',
  });
  // ARU-221: never follow a redirect and never use what one led to. With redirect: 'manual' Deno and Node hand back
  // the 3xx itself (a browser-style fetch hands back an 'opaqueredirect' with status 0). `redirected` and `url` are
  // the belt for a fetch that followed one anyway: the answer must come from the address that was checked.
  const redirect =
    (response.status >= 300 && response.status < 400) || response.type === 'opaqueredirect' || response.redirected;
  if (redirect || (response.url && !sendsInside(response.url, origin, prefix))) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(redirect ? `storage ${response.status}: redirect not followed` : 'storage: answer from another address');
  }
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    // Storage answers a missing object with 404, or with 400 and a body that says not found / "statusCode":"404".
    if (response.status === 404 || /not[ _]?found|"404"/i.test(text)) return null;
    throw new Error(`storage ${response.status}: ${text.slice(0, 200) || response.statusText}`);
  }
  return readBody(response.body, lengthOf(response) ?? size);
}
