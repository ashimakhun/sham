/**
 * @jest-environment node
 */
// ARU-212 (ARU-192 AC 9, Memory): the function holds a file's bytes once. readBody() fills one buffer of the file's
// size as the chunks arrive; downloadObject() reads a storage object that way (content-length, or the size given),
// answers null for a missing object and throws for any other error.
import { downloadObject, isSafeObjectPath, readBody } from './storage-download';

const MB = 1024 * 1024;
/** A body that arrives in chunks of `step` bytes, each its own buffer; bytes are 0, 1, 2, … mod 251. */
function bodyOf(total: number, step = 65536, failAt = -1) {
  let sent = 0;
  let chunks = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (failAt >= 0 && sent >= failAt) return c.error(new Error('connection lost'));
      if (sent >= total) return c.close();
      const k = Math.min(step, total - sent);
      const chunk = new Uint8Array(k);
      for (let i = 0; i < k; i++) chunk[i] = (sent + i) % 251;
      sent += k;
      chunks++;
      c.enqueue(chunk);
    },
  });
  return { stream, chunks: () => chunks };
}
const isSequence = (data: Uint8Array) => data.every((b, i) => b === i % 251);

describe('readBody', () => {
  it('a known size: the chunks go straight into one buffer of exactly that size', async () => {
    const { stream, chunks } = bodyOf(300_000, 65536);
    const data = await readBody(stream, 300_000);
    expect(chunks()).toBe(5);
    expect(data.byteLength).toBe(300_000);
    // Its own buffer of the file's size: nothing bigger is kept alive behind it.
    expect(data.buffer.byteLength).toBe(300_000);
    expect(data.byteOffset).toBe(0);
    expect(isSequence(data)).toBe(true);
  });

  it('a known size: only one buffer of the file\'s size is made (no Blob, no second copy)', async () => {
    const size = 8 * MB;
    const made: number[] = [];
    const Real = globalThis.Uint8Array;
    // Count every big allocation while the body is read (the 64 KB chunks are the network's, not ours).
    const Counting = new Proxy(Real, {
      construct(target, args: unknown[]) {
        if (typeof args[0] === 'number' && args[0] >= MB) made.push(args[0]);
        return Reflect.construct(target, args) as object;
      },
    });
    const { stream } = bodyOf(size);
    const blob = jest.spyOn(Response.prototype, 'blob');
    const arrayBuffer = jest.spyOn(Response.prototype, 'arrayBuffer');
    globalThis.Uint8Array = Counting as typeof Uint8Array;
    let data: Uint8Array;
    try {
      data = await readBody(stream, size);
    } finally {
      globalThis.Uint8Array = Real;
    }
    expect(made).toEqual([size]);
    expect(blob).not.toHaveBeenCalled();
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(data.byteLength).toBe(size);
    blob.mockRestore();
    arrayBuffer.mockRestore();
  });

  it('no size: the chunks are collected and joined once', async () => {
    for (const size of [undefined, null, Number.NaN, -1]) {
      const data = await readBody(bodyOf(150_000, 4096).stream, size);
      expect(data.byteLength).toBe(150_000);
      expect(data.buffer.byteLength).toBe(150_000);
      expect(isSequence(data)).toBe(true);
    }
  });

  it('a body longer than the size given is still returned whole', async () => {
    const data = await readBody(bodyOf(100_000, 30_000).stream, 70_000);
    expect(data.byteLength).toBe(100_000);
    expect(isSequence(data)).toBe(true);
  });

  it('a body shorter than the size given is returned at its real length', async () => {
    const data = await readBody(bodyOf(40_000, 30_000).stream, 70_000);
    expect(data.byteLength).toBe(40_000);
    expect(isSequence(data)).toBe(true);
  });

  it('an empty or missing body is 0 bytes', async () => {
    expect((await readBody(bodyOf(0).stream, 0)).byteLength).toBe(0);
    expect((await readBody(bodyOf(0).stream)).byteLength).toBe(0);
    expect((await readBody(null, 10)).byteLength).toBe(0);
    expect((await readBody(undefined)).byteLength).toBe(0);
  });

  it('a body that breaks half-way rejects (the ZIP is cut off, as before)', async () => {
    await expect(readBody(bodyOf(200_000, 65536, 131_072).stream, 200_000)).rejects.toThrow('connection lost');
  });
});

describe('downloadObject', () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const deps = (respond: () => Response) => ({
    baseUrl: 'https://proj.supabase.co',
    key: 'service-key',
    fetch: async (url: string, init: { headers: Record<string, string> }) => {
      calls.push({ url, headers: init.headers });
      return respond();
    },
  });
  beforeEach(() => {
    calls.length = 0;
  });

  it('asks Storage for the object of that bucket with the service key, and returns its bytes', async () => {
    const d = deps(() => new Response(bodyOf(90_000).stream, { status: 200, headers: { 'content-length': '90000' } }));
    const data = await downloadObject(d, 'homework-files', 'u-1/h-1/file.pdf');
    expect(calls).toEqual([
      {
        url: 'https://proj.supabase.co/storage/v1/object/homework-files/u-1/h-1/file.pdf',
        headers: { authorization: 'Bearer service-key', apikey: 'service-key' },
      },
    ]);
    expect(data?.byteLength).toBe(90_000);
    expect(data?.buffer.byteLength).toBe(90_000);
    expect(isSequence(data!)).toBe(true);
  });

  it('the photo bucket, and a path with characters that need encoding (the slashes stay)', async () => {
    const d = deps(() => new Response(bodyOf(10).stream, { status: 200 }));
    await downloadObject(d, 'homework', 'u 1/h#2/1.jpg');
    expect(calls[0].url).toBe('https://proj.supabase.co/storage/v1/object/homework/u%201/h%232/1.jpg');
  });

  it('no content-length: the size given (a PDF\'s stored size) is used; neither: still the whole file', async () => {
    const d = deps(() => new Response(bodyOf(70_000).stream, { status: 200 }));
    const withSize = await downloadObject(d, 'homework-files', 'u/h/file.pdf', 70_000);
    expect(withSize?.buffer.byteLength).toBe(70_000);
    const without = await downloadObject(d, 'homework', 'u/h/1.jpg', null);
    expect(without?.byteLength).toBe(70_000);
    expect(isSequence(without!)).toBe(true);
  });

  it('content-length wins over the size given; with content-encoding it is ignored', async () => {
    const plain = deps(() => new Response(bodyOf(50_000).stream, { status: 200, headers: { 'content-length': '50000' } }));
    expect((await downloadObject(plain, 'homework-files', 'u/h/file.pdf', 999))?.byteLength).toBe(50_000);
    const encoded = deps(
      () => new Response(bodyOf(50_000).stream, { status: 200, headers: { 'content-length': '123', 'content-encoding': 'gzip' } }),
    );
    const data = await downloadObject(encoded, 'homework', 'u/h/1.jpg');
    expect(data?.byteLength).toBe(50_000);
    expect(isSequence(data!)).toBe(true);
  });

  it.each([
    ['404', 404, '{"statusCode":"404","error":"not_found","message":"Object not found"}'],
    ['400 with a not-found body (older Storage)', 400, '{"statusCode":"404","error":"Not found","message":"The resource was not found"}'],
    ['400 with error not_found', 400, '{"error":"not_found"}'],
    ['404 with no body', 404, ''],
  ])('a missing object (%s) is null: the ZIP leaves it out', async (_what, status, body) => {
    expect(await downloadObject(deps(() => new Response(body, { status })), 'homework', 'u/h/1.jpg')).toBeNull();
  });

  it.each([
    [500, '{"message":"Internal Server Error"}', 'storage 500: {"message":"Internal Server Error"}'],
    [403, '{"error":"Unauthorized","message":"new row violates row-level security policy"}', 'storage 403: {"error":"Unauthorized"'],
    [400, '{"error":"InvalidKey","message":"Invalid key"}', 'storage 400: {"error":"InvalidKey"'],
    [503, '', 'storage 503'],
  ])('any other error (%i) throws: the ZIP is cut off', async (status, body, message) => {
    await expect(downloadObject(deps(() => new Response(body, { status })), 'homework', 'u/h/1.jpg')).rejects.toThrow(message);
  });

  it('a network failure throws', async () => {
    const d = deps(() => {
      throw new Error('fetch failed');
    });
    await expect(downloadObject(d, 'homework', 'u/h/1.jpg')).rejects.toThrow('fetch failed');
  });

  // ARU-216: a path that climbs out of its folder is never asked for (the service key would go to another address).
  it.each([
    'u/h/../../x/1.jpg',
    'u/h/../../../../../auth/v1/admin/users',
    'u/h/./1.jpg',
    'u/h/..',
    '../x',
    './x',
    'u//h/1.jpg',
    '/u/h/1.jpg',
    'u/h/',
    '',
    'u/h\\..\\..\\x',
    'u/h/1.jpg\n',
  ])('a path with a dot, empty or backslash part (%j) makes no request and is left out', async (path) => {
    const d = deps(() => new Response(bodyOf(10).stream, { status: 200 }));
    expect(await downloadObject(d, 'homework', path)).toBeNull();
    expect(calls).toEqual([]);
  });

  it('an encoded dot part is not asked for either, in any letter case', async () => {
    const d = deps(() => new Response(bodyOf(10).stream, { status: 200 }));
    for (const path of ['u/h/%2e%2e/x', 'u/h/%2E%2E/x', 'u/h/..%2fx', 'u/h/..%2Fx', 'u/h/..%5cx', 'u/h/..%5Cx']) {
      expect(await downloadObject(d, 'homework', path)).toBeNull();
    }
    expect(calls).toEqual([]);
  });

  it('names that only look like dots are fine', async () => {
    const d = deps(() => new Response(bodyOf(10).stream, { status: 200 }));
    await downloadObject(d, 'homework', 'u/h/...jpg');
    await downloadObject(d, 'homework', 'u/h/..a/.b');
    expect(calls.map((c) => new URL(c.url).pathname)).toEqual([
      '/storage/v1/object/homework/u/h/...jpg',
      '/storage/v1/object/homework/u/h/..a/.b',
    ]);
  });
});

describe('isSafeObjectPath', () => {
  it('accepts ordinary paths and refuses dot, empty and backslash parts', () => {
    expect(isSafeObjectPath('u-1/h-1/1.jpg')).toBe(true);
    expect(isSafeObjectPath('u-1/h-1/file.pdf')).toBe(true);
    for (const bad of ['a/../b', 'a/./b', '..', '.', 'a//b', '/a', 'a/', '', 'a\\b']) {
      expect(isSafeObjectPath(bad)).toBe(false);
    }
  });
});
