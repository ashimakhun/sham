// ARU-212 (ARU-192 AC 9, Memory): a storage object read so that its bytes are held once. The response body is read
// chunk by chunk straight into one buffer of the file's size (content-length, or the size the caller knows). There is
// no Blob followed by an arrayBuffer() copy, which held a 25 MB PDF two to three times. No imports, so Jest can test
// it; homework-photos-zip/index.ts wires it to Supabase Storage.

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
  fetch: (url: string, init: { headers: Record<string, string> }) => Promise<Response>;
};

/** content-length as a number, or null when it is missing or the body is encoded (then it isn't the file's size). */
function lengthOf(response: Response): number | null {
  if (response.headers.get('content-encoding')) return null;
  const raw = response.headers.get('content-length');
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  return Number(raw);
}

/**
 * One object of a private bucket, authenticated with the service key: its bytes held once (readBody), null when it
 * isn't there (the ZIP leaves that file out), and an error for anything else (the ZIP is cut off), as before.
 * `size` is used only when the response has no usable content-length (a PDF's stored size).
 */
export async function downloadObject(
  deps: StorageDownloadDeps,
  bucket: string,
  path: string,
  size?: number | null,
): Promise<Uint8Array | null> {
  const object = path.split('/').map(encodeURIComponent).join('/');
  const response = await deps.fetch(`${deps.baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${object}`, {
    headers: { authorization: `Bearer ${deps.key}`, apikey: deps.key },
  });
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    // Storage answers a missing object with 404, or with 400 and a body that says not found / "statusCode":"404".
    if (response.status === 404 || /not[ _]?found|"404"/i.test(text)) return null;
    throw new Error(`storage ${response.status}: ${text.slice(0, 200) || response.statusText}`);
  }
  return readBody(response.body, lengthOf(response) ?? size);
}
