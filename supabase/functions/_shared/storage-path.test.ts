/**
 * @jest-environment node
 */
// ARU-216 (ARU-191 AC 13): no Storage request is made with the service key for a path that could leave its bucket.
// One check (storage-path.ts) is used by the ZIP download, the only place that builds an address from a stored path.
// A refused file is left out, the refusal is logged (bucket and reason), and no log line or response holds the key.
// ARU-220: the daily deletion job and account / workspace deletion do NOT use the check: storage.remove() sends the
// names in the request body, so they remove every listed name, also one the check refuses.
import { handleDeleteAccountRequest, type DeleteAccountDeps, type StorageObject } from './delete-account';
import { handlePhotoZipRequest, type PhotoZipDeps, type ZipPhoto } from './homework-photos-zip';
import { handlePhotoDeletionRequest, type PhotoDeletionDeps, type PhotoDeletionReport } from './photo-deletion';
import { downloadObject, sendsInside } from './storage-download';
import { isSafeObjectPath, storagePathProblem } from './storage-path';

const KEY = 'sb_secret_SERVICE-KEY-do-not-leak';
const ORIGIN = 'https://proj.supabase.co';
const U = '11111111-1111-4111-8111-111111111111';
const H = '22222222-2222-4222-8222-222222222222';

/** Every way of writing an encoded dot, slash or backslash: both hex digits in either letter case. */
const ENCODED = ['%2e', '%2E', '%2f', '%2F', '%5c', '%5C'];

/** Paths that must never be requested, with the reason. */
const BAD: [string, string][] = [
  [`${U}/${H}/../../x/1.jpg`, 'dot part'],
  [`${U}/${H}/../../../other/hw/1.jpg`, 'dot part'],
  // Resolves to /auth/v1/admin/users on the project's origin.
  [`${U}/${H}/../../../../../../auth/v1/admin/users`, 'dot part'],
  [`${U}/${H}/../../../../../auth/v1/admin/users`, 'dot part'],
  [`${U}/${H}/../../../../../rest/v1/profiles`, 'dot part'],
  [`${U}/${H}/./1.jpg`, 'dot part'],
  [`${U}/${H}/..`, 'dot part'],
  [`${U}/${H}/.`, 'dot part'],
  ['../x', 'dot part'],
  ['./x', 'dot part'],
  ['..', 'dot part'],
  ['.', 'dot part'],
  [`${U}//${H}/1.jpg`, 'empty part'],
  [`${U}/${H}//1.jpg`, 'empty part'],
  [`${U}/${H}/`, 'empty part'],
  [`/${U}/${H}/1.jpg`, 'leading slash'],
  ['//evil.example/x', 'leading slash'],
  ['/', 'leading slash'],
  ['', 'empty'],
  [`${U}/${H}\\..\\..\\x`, 'backslash'],
  [`${U}/${H}/..\\1.jpg`, 'backslash'],
  [`${U}/${H}/a\\b.jpg`, 'backslash'],
  [`${U}/${H}/1.jpg\n`, 'control character'],
  // URL parsing drops tab, CR and LF: these would become '..' parts.
  [`${U}/${H}/.\n./x`, 'control character'],
  [`${U}/${H}/.\t./x`, 'control character'],
  [`${U}/${H}/.\r./x`, 'control character'],
  [`${U}/${H}/\u0000.jpg`, 'control character'],
  [`${U}/${H}/a\u007fb.jpg`, 'control character'],
  [`${U}/${H}/a\u0085b.jpg`, 'control character'],
  ...ENCODED.flatMap((e): [string, string][] => [
    [`${U}/${H}/${e}${e}/x`, 'encoded dot, slash or backslash'],
    [`${U}/${H}/a${e}b.jpg`, 'encoded dot, slash or backslash'],
    [`${U}/${H}/..${e}..${e}x`, 'encoded dot, slash or backslash'],
  ]),
  [`${U}/${H}/.%2e/x`, 'encoded dot, slash or backslash'],
  [`${U}/${H}/%2E./x`, 'encoded dot, slash or backslash'],
];

/** Paths that must keep working, with the address path they are requested at (bucket `homework`). */
const GOOD: [string, string][] = [
  [`${U}/${H}/1.jpg`, `/storage/v1/object/homework/${U}/${H}/1.jpg`],
  [`${U}/${H}/10.jpg`, `/storage/v1/object/homework/${U}/${H}/10.jpg`],
  [`${U}/a1.jpg`, `/storage/v1/object/homework/${U}/a1.jpg`],
  [`${U}/${H}/Домашняя работа 1.jpg`, `/storage/v1/object/homework/${U}/${H}/${encodeURIComponent('Домашняя работа 1.jpg')}`],
  [`${U}/${H}/Үй жұмысы.jpg`, `/storage/v1/object/homework/${U}/${H}/${encodeURIComponent('Үй жұмысы.jpg')}`],
  [`${U}/${H}/my photo (2).jpg`, `/storage/v1/object/homework/${U}/${H}/my%20photo%20(2).jpg`],
  [`${U}/${H}/...jpg`, `/storage/v1/object/homework/${U}/${H}/...jpg`],
  [`${U}/${H}/..a/.b`, `/storage/v1/object/homework/${U}/${H}/..a/.b`],
  [`${U}/${H}/a..b.jpg`, `/storage/v1/object/homework/${U}/${H}/a..b.jpg`],
  [`${U}/${H}/100%.jpg`, `/storage/v1/object/homework/${U}/${H}/100%25.jpg`],
  [`${U}/${H}/a%20b#c?d.jpg`, `/storage/v1/object/homework/${U}/${H}/a%2520b%23c%3Fd.jpg`],
];

describe('storagePathProblem', () => {
  it.each(BAD)('%j is refused: %s', (path, reason) => {
    expect(storagePathProblem(path)).toBe(reason);
    expect(isSafeObjectPath(path)).toBe(false);
  });

  it.each(GOOD.map(([p]) => [p]))('%j is fine', (path) => {
    expect(storagePathProblem(path)).toBeNull();
    expect(isSafeObjectPath(path)).toBe(true);
  });

  it('refuses anything that is not a text', () => {
    for (const v of [null, undefined, 1, {}, ['a/b']]) expect(storagePathProblem(v)).toBe('not a text');
  });
});

describe('downloadObject: the address that is requested', () => {
  function world(baseUrl = ORIGIN) {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const logs: string[] = [];
    const deps = {
      baseUrl,
      key: KEY,
      fetch: async (url: string, init: { headers: Record<string, string> }) => {
        calls.push({ url, headers: init.headers });
        return new Response(new TextEncoder().encode('file bytes'), { status: 200 });
      },
      log: (line: string) => logs.push(line),
    };
    return { deps, calls, logs };
  }

  it.each(BAD)('%j makes no request, is left out (null) and is logged without the key (%s)', async (path, reason) => {
    for (const bucket of ['homework', 'homework-files']) {
      const { deps, calls, logs } = world();
      expect(await downloadObject(deps, bucket, path)).toBeNull();
      expect(calls).toEqual([]);
      expect(logs).toEqual([`storage path refused (${bucket}): ${reason}`]);
      expect(logs.join('\n')).not.toContain(KEY);
    }
  });

  it.each(GOOD)('%j is requested at %s on the project origin, with the key only in the headers', async (path, sent) => {
    const { deps, calls, logs } = world();
    const data = await downloadObject(deps, 'homework', path);
    expect(new TextDecoder().decode(data!)).toBe('file bytes');
    expect(calls).toHaveLength(1);
    // The address exactly as fetch sends it (new URL resolves what fetch resolves).
    const url = new URL(calls[0].url);
    expect(url.href).toBe(calls[0].url);
    expect(url.origin).toBe(ORIGIN);
    expect(url.pathname).toBe(sent);
    expect(url.search).toBe('');
    expect(url.hash).toBe('');
    expect(calls[0].url).not.toContain(KEY);
    expect(calls[0].headers).toEqual({ authorization: `Bearer ${KEY}`, apikey: KEY });
    expect(logs).toEqual([]);
  });

  it('without the first check, the address check alone stops every bad path that URL parsing would move', () => {
    // What downloadObject would build, parsed the way fetch parses it.
    const built = (path: string) => `${ORIGIN}/storage/v1/object/homework/${path.split('/').map(encodeURIComponent).join('/')}`;
    const prefix = '/storage/v1/object/homework/';
    expect(new URL(built(`${U}/${H}/../../../../../../auth/v1/admin/users`)).pathname).toBe('/auth/v1/admin/users');
    expect(new URL(built(`${U}/${H}/../../../../../auth/v1/admin/users`)).pathname).toBe('/storage/auth/v1/admin/users');
    for (const path of [
      `${U}/${H}/../../../../../../auth/v1/admin/users`,
      `${U}/${H}/../../../../../auth/v1/admin/users`,
      `${U}/${H}/../../../homework-files/${U}/${H}/file.pdf`,
      '../materials/x.pdf',
      '..',
    ]) {
      expect(sendsInside(built(path), ORIGIN, prefix)).toBe(false);
    }
    // A raw address that names another host, another scheme, a user part, or only the bucket itself.
    for (const url of [
      `https://evil.example${prefix}u/h/1.jpg`,
      `http://proj.supabase.co${prefix}u/h/1.jpg`,
      `https://proj.supabase.co:8443${prefix}u/h/1.jpg`,
      `https://proj.supabase.co@evil.example${prefix}u/h/1.jpg`,
      `https://user:pw@proj.supabase.co${prefix}u/h/1.jpg`,
      `${ORIGIN}${prefix}`,
      `${ORIGIN}/storage/v1/object/homework`,
      `${ORIGIN}/storage/v1/object/homework-files/u/h/1.jpg`,
      `${ORIGIN}/storage/v1/object/sign/homework/u/h/1.jpg`,
      `${ORIGIN}/x${prefix}u/h/1.jpg`,
      `${ORIGIN}${prefix}%2e%2e/%2e%2e/x`,
      `${ORIGIN}${prefix}u\\..\\..\\..\\x`,
      'not an address',
    ]) {
      expect(sendsInside(url, ORIGIN, prefix)).toBe(false);
    }
    expect(sendsInside(`${ORIGIN}${prefix}u/h/1.jpg`, ORIGIN, prefix)).toBe(true);
  });

  it('a bucket name that could change the address makes no request', async () => {
    for (const bucket of ['..', '.', '', 'homework/../materials', 'a\\b', '%2e%2e']) {
      const { deps, calls, logs } = world();
      expect(await downloadObject(deps, bucket, `${U}/${H}/1.jpg`)).toBeNull();
      expect(calls).toEqual([]);
      expect(logs).toHaveLength(1);
    }
  });

  it('the project address with a trailing slash still works; one that is not an address makes no request', async () => {
    const slash = world(`${ORIGIN}/`);
    await downloadObject(slash.deps, 'homework', `${U}/${H}/1.jpg`);
    expect(slash.calls.map((c) => c.url)).toEqual([`${ORIGIN}/storage/v1/object/homework/${U}/${H}/1.jpg`]);
    const none = world('');
    expect(await downloadObject(none.deps, 'homework', `${U}/${H}/1.jpg`)).toBeNull();
    expect(none.calls).toEqual([]);
    expect(none.logs).toEqual(['storage path refused (homework): project address']);
  });

  it('a Storage error is thrown without the key in its text', async () => {
    const { deps } = world();
    deps.fetch = async () => new Response('{"message":"Internal"}', { status: 500 });
    const error = await downloadObject(deps, 'homework', `${U}/${H}/1.jpg`).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).not.toContain(KEY);
  });
});

describe('homework-photos-zip: a bad stored path is left out and the good files are still served', () => {
  const FN = `${ORIGIN}/functions/v1/homework-photos-zip`;
  const row = (n: number, path: string, kind: 'photo' | 'pdf' = 'photo'): ZipPhoto => ({
    homework_id: `h${n}`,
    photo_path: path,
    course_id: 'A',
    course_title: 'Algebra',
    homework_title: `Homework ${n}`,
    assignment_title: `Assignment ${n}`,
    sent_at: new Date(Date.UTC(2026, 9, 1) + n * 60_000).toISOString(),
    position: 1,
    photo_count: 1,
    kind,
    size: 300_000,
  });

  function setup(rows: ZipPhoto[]) {
    const fetched: string[] = [];
    const logs: string[] = [];
    let link: { userId: string; homeworkIds: string[]; photoPaths: string[] } | null = null;
    let zipped: { name: string; data: Uint8Array }[] = [];
    const d: PhotoZipDeps = {
      userFromToken: async () => ({ id: U }),
      photosFor: async () => rows,
      saveLink: async (l) => {
        link = { userId: l.userId, homeworkIds: l.homeworkIds, photoPaths: l.photoPaths };
      },
      claimLink: async () => link,
      // The real download, wired as homework-photos-zip/index.ts wires it, over a fake Storage.
      download: (path, kind, size) =>
        downloadObject(
          {
            baseUrl: ORIGIN,
            key: KEY,
            fetch: async (url) => {
              fetched.push(url);
              return new Response(new TextEncoder().encode(`bytes of ${new URL(url).pathname}`), { status: 200 });
            },
            log: (line) => logs.push(line),
          },
          kind === 'pdf' ? 'homework-files' : 'homework',
          path,
          size,
        ),
      zip: (files) => {
        zipped = files;
        return new TextEncoder().encode(files.map((f) => f.name).join('\n'));
      },
      newToken: () => 'tok',
      hash: async (t) => `hash:${t}`,
      functionUrl: FN,
      now: () => new Date('2026-11-08T10:00:00Z'),
      log: (line) => logs.push(line),
    };
    const post = () => new Request(FN, { method: 'POST', headers: { authorization: 'Bearer jwt-me' }, body: '{}' });
    return { d, fetched, logs, post, zipped: () => zipped };
  }

  it('one climbing photo and one climbing PDF among three good files: the ZIP has the three good files', async () => {
    const w = setup([
      row(1, `${U}/h1/1.jpg`),
      row(2, `${U}/h2/../../../../../../auth/v1/admin/users`),
      row(3, `${U}/h3/Фото 1.jpg`),
      row(4, `${U}/h4/../../../homework/${U}/h1/1.jpg`, 'pdf'),
      row(5, `${U}/h5/file.pdf`, 'pdf'),
    ]);
    const made = await handlePhotoZipRequest(w.post(), w.d);
    const madeText = await made.text();
    expect(made.status).toBe(200);
    const res = await handlePhotoZipRequest(new Request(JSON.parse(madeText).url), w.d);
    const body = await res.text();
    expect(res.status).toBe(200);
    expect(w.zipped().map((f) => new TextDecoder().decode(f.data))).toEqual([
      `bytes of /storage/v1/object/homework/${U}/h1/1.jpg`,
      `bytes of /storage/v1/object/homework/${U}/h3/${encodeURIComponent('Фото 1.jpg')}`,
      `bytes of /storage/v1/object/homework-files/${U}/h5/file.pdf`,
    ]);
    // Only the three good objects were asked for, each inside its own bucket on the project's origin.
    expect(w.fetched.map((u) => new URL(u).origin)).toEqual([ORIGIN, ORIGIN, ORIGIN]);
    expect(w.fetched.map((u) => new URL(u).pathname)).toEqual([
      `/storage/v1/object/homework/${U}/h1/1.jpg`,
      `/storage/v1/object/homework/${U}/h3/${encodeURIComponent('Фото 1.jpg')}`,
      `/storage/v1/object/homework-files/${U}/h5/file.pdf`,
    ]);
    expect(w.logs).toContain('storage path refused (homework): dot part');
    expect(w.logs).toContain('storage path refused (homework-files): dot part');
    // The key is nowhere a caller or a log reader could see it.
    const seen = [madeText, body, ...w.logs, ...w.fetched, ...[...made.headers, ...res.headers].flat()].join('\n');
    expect(seen).not.toContain(KEY);
  });

  it('the streamed ZIP (as deployed) also holds only the good files', async () => {
    const w = setup([row(1, `${U}/h1/../x.jpg`), row(2, `${U}/h2/1.jpg`), row(3, `${U}/h3/%2e%2e/1.jpg`), row(4, `${U}/h4/1.jpg`)]);
    delete w.d.zip;
    const { url } = await (await handlePhotoZipRequest(w.post(), w.d)).json();
    const res = await handlePhotoZipRequest(new Request(url), w.d);
    expect(res.status).toBe(200);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const text = new TextDecoder('latin1').decode(bytes);
    expect(text).toContain(`bytes of /storage/v1/object/homework/${U}/h2/1.jpg`);
    expect(text).toContain(`bytes of /storage/v1/object/homework/${U}/h4/1.jpg`);
    // End of central directory: 2 entries.
    expect(new DataView(bytes.buffer, bytes.byteOffset + bytes.byteLength - 22).getUint16(10, true)).toBe(2);
    expect(w.fetched).toHaveLength(2);
    expect(text).not.toContain(KEY);
    expect(w.logs.join('\n')).not.toContain(KEY);
  });

  it('a link whose only file has a bad path answers 410 and asks Storage for nothing', async () => {
    const w = setup([row(1, `${U}/h1/../../../../../../auth/v1/admin/users`)]);
    const { url } = await (await handlePhotoZipRequest(w.post(), w.d)).json();
    const res = await handlePhotoZipRequest(new Request(url), w.d);
    expect(res.status).toBe(410);
    expect(w.fetched).toEqual([]);
    expect(await res.text()).not.toContain(KEY);
  });
});

describe('ARU-220 photo-deletion: every listed name is removed, also one the path check refuses', () => {
  const SECRET = 'photo-secret-123';
  const post = () =>
    new Request(`${ORIGIN}/functions/v1/photo-deletion`, { method: 'POST', headers: { 'x-cron-secret': SECRET }, body: '{}' });

  it('leftovers and due files with refused names are removed and marked like any other; nothing is skipped', async () => {
    const removed: string[][] = [];
    const pdfRemoved: string[][] = [];
    const marked: string[] = [];
    const pdfMarked: string[] = [];
    const logs: string[] = [];
    const leftovers = ['u/left/1.jpg', 'u/left/../../other/1.jpg', 'u/left/a%2eb.jpg', 'u/left/2.jpg'];
    const due = [
      { homework_id: 'h1', photo_path: 'u/h1/1.jpg' },
      { homework_id: 'h2', photo_path: 'u/h2/../../../materials/x.pdf' },
      { homework_id: 'h3', photo_path: 'u/h3/%2E%2e/1.jpg' },
      { homework_id: 'h4', photo_path: 'u/h4/Фото 1.jpg' },
    ];
    const pdfLeftovers = ['/u/x/file.pdf', 'u/x/file.pdf', 'u\\x\\file.pdf', 'u/x/a\nb.pdf'];
    const pdfDue = [
      { homework_id: 'h5', photo_path: 'u/h5/./file.pdf' },
      { homework_id: 'h6', photo_path: 'u/h6/file.pdf' },
    ];
    const d: PhotoDeletionDeps = {
      start: async () => ({ start_date: '2026-12-08', first_run: false }),
      leftovers: async () => leftovers,
      due: async () => due,
      remove: async (paths) => {
        removed.push(paths);
      },
      markRemoved: async (photos) => {
        marked.push(...photos.map((p) => p.photo_path));
        return photos.length;
      },
      pdfs: {
        leftovers: async () => pdfLeftovers,
        due: async () => pdfDue,
        remove: async (paths) => {
          pdfRemoved.push(paths);
        },
        markRemoved: async (pdfs) => {
          pdfMarked.push(...pdfs.map((p) => p.photo_path));
          return pdfs.length;
        },
      },
      log: (line) => logs.push(line),
    };
    const res = await handlePhotoDeletionRequest(post(), SECRET, d);
    const text = await res.text();
    const report = JSON.parse(text) as PhotoDeletionReport;
    // The names reach Storage exactly as they are stored (in the request body), in the listed order.
    expect(removed).toEqual([leftovers, due.map((p) => p.photo_path)]);
    expect(marked).toEqual(due.map((p) => p.photo_path));
    expect(pdfRemoved).toEqual([pdfLeftovers, pdfDue.map((p) => p.photo_path)]);
    expect(pdfMarked).toEqual(pdfDue.map((p) => p.photo_path));
    expect(report).toMatchObject({
      deleted: 4,
      failed: 0,
      leftovers_deleted: 4,
      leftovers_failed: 0,
      pdfs_deleted: 2,
      pdfs_failed: 0,
      pdf_leftovers_deleted: 4,
      pdf_leftovers_failed: 0,
    });
    // No refusal, and no stored name or secret in any log line or in the answer.
    expect(logs.join('\n')).not.toMatch(/refused/);
    for (const name of [...leftovers, ...pdfLeftovers, ...due.map((p) => p.photo_path)]) {
      expect([text, ...logs].join('\n')).not.toContain(name);
    }
    expect([text, ...logs].join('\n')).not.toContain(SECRET);
  });
});

describe('ARU-220 delete-account: every listed object is removed, also one the path check refuses', () => {
  const ME = { id: 'u-me', email: 'me@x.test' };
  function setup(objects: StorageObject[], workspace = false, failName?: string) {
    const removed: [string, string[]][] = [];
    const logs: string[] = [];
    const done: string[] = [];
    const d: DeleteAccountDeps = {
      userFromToken: async () => ME,
      checkPassword: async () => 'ok' as const,
      problem: async () => null,
      storageObjects: async () => objects,
      removeObjects: async (bucket, names) => {
        if (failName !== undefined && names.includes(failName)) throw new Error('storage 400: Invalid key');
        removed.push([bucket, names]);
      },
      deleteUser: async (id) => {
        done.push(`user:${id}`);
      },
      workspaceTarget: async () => (workspace ? { workspaceId: 'w1', name: 'My school', otherAccounts: 0 } : null),
      workspaceStorageObjects: async () => objects,
      deleteWorkspace: async (id) => {
        done.push(`workspace:${id}`);
      },
      log: (line) => logs.push(line),
    };
    return { d, removed, logs, done };
  }
  const request = (body: Record<string, unknown>) =>
    new Request(`${ORIGIN}/functions/v1/delete-account`, {
      method: 'POST',
      headers: { authorization: 'Bearer jwt-me', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const OBJECTS: StorageObject[] = [
    { bucket_id: 'homework', name: 'u-me/h1/1.jpg' },
    { bucket_id: 'homework', name: 'u-me/h1/../../u-other/h9/1.jpg' },
    { bucket_id: 'homework', name: 'u-me/h1/a%2eb.jpg' },
    { bucket_id: 'homework-files', name: 'u-me/h2/file.pdf' },
    { bucket_id: 'homework-files', name: 'u-me/h2/%2f..%5Cfile.pdf' },
    { bucket_id: 'materials', name: 'u-me\\x\\1.pdf' },
    { bucket_id: 'payment-proofs', name: 'u-me/Чек 1.jpg' },
    { bucket_id: 'payment-proofs', name: 'u-me/a\nb.jpg' },
  ];
  const ALL: [string, string[]][] = [
    ['homework', ['u-me/h1/1.jpg', 'u-me/h1/../../u-other/h9/1.jpg', 'u-me/h1/a%2eb.jpg']],
    ['homework-files', ['u-me/h2/file.pdf', 'u-me/h2/%2f..%5Cfile.pdf']],
    ['materials', ['u-me\\x\\1.pdf']],
    ['payment-proofs', ['u-me/Чек 1.jpg', 'u-me/a\nb.jpg']],
  ];

  it('the issue\'s case: all three names reach removeObjects, then the account is deleted', async () => {
    const w = setup([
      { bucket_id: 'homework', name: 'u/h/1.jpg' },
      { bucket_id: 'homework', name: 'u/h/a%2eb.jpg' },
      { bucket_id: 'homework', name: 'u/h/../x.jpg' },
    ]);
    const res = await handleDeleteAccountRequest(request({ password: 'secret1' }), w.d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true, files: 3 });
    expect(w.removed).toEqual([['homework', ['u/h/1.jpg', 'u/h/a%2eb.jpg', 'u/h/../x.jpg']]]);
    expect(w.done).toEqual(['user:u-me']);
  });

  it('badly named files in every bucket are removed with the rest, and nothing is logged as refused', async () => {
    const w = setup(OBJECTS);
    const res = await handleDeleteAccountRequest(request({ password: 'secret1' }), w.d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true, files: 8 });
    expect(w.removed).toEqual(ALL);
    expect(w.done).toEqual(['user:u-me']);
    expect(w.logs.join('\n')).not.toMatch(/refused/);
    for (const o of OBJECTS) expect(w.logs.join('\n')).not.toContain(o.name);
  });

  it.each(OBJECTS.map((o) => [o.name]))(
    'when %j can\'t be removed, the answer is 500 "files", the account is kept and never reported deleted',
    async (name) => {
      const w = setup(OBJECTS, false, name);
      const res = await handleDeleteAccountRequest(request({ password: 'secret1' }), w.d);
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toMatchObject({ code: 'failed', step: 'files' });
      expect(body.deleted).toBeUndefined();
      expect(w.done).toEqual([]);
      expect(JSON.stringify(body)).not.toContain(name);
    },
  );

  it('a retry after the failure removes the files again and then deletes the account', async () => {
    const failing = setup(OBJECTS, false, 'u-me/h2/%2f..%5Cfile.pdf');
    expect((await handleDeleteAccountRequest(request({ password: 'secret1' }), failing.d)).status).toBe(500);
    expect(failing.done).toEqual([]);
    const w = setup(OBJECTS);
    expect((await handleDeleteAccountRequest(request({ password: 'secret1' }), w.d)).status).toBe(200);
    expect(w.removed).toEqual(ALL);
    expect(w.done).toEqual(['user:u-me']);
  });

  it('the same when the teacher deletes the workspace: every name is removed', async () => {
    const w = setup(OBJECTS, true);
    const res = await handleDeleteAccountRequest(request({ password: 'secret1', workspace_name: 'My school' }), w.d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: true, files: 8, workspace: true });
    expect(w.removed).toEqual(ALL);
    expect(w.done).toEqual(['workspace:u-me']);
    expect(w.logs.join('\n')).not.toMatch(/refused/);
  });

  it('workspace deletion: a file that can\'t be removed keeps the workspace and the account (500 "files")', async () => {
    const w = setup(OBJECTS, true, 'u-me/h1/../../u-other/h9/1.jpg');
    const res = await handleDeleteAccountRequest(request({ password: 'secret1', workspace_name: 'My school' }), w.d);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ code: 'failed', step: 'files' });
    expect(w.done).toEqual([]);
  });
});
