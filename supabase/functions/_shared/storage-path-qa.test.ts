/**
 * @jest-environment node
 */
// ARU-216 QA (ARU-191 AC 13): an attacker's view of the Edge Function half. The dev's own cases are in
// storage-path.test.ts; this file asks one question of every input: is a request made with the service key, and if
// so, to exactly which address once it is normalised the way fetch normalises it? The only allowed answers are "no
// request" or "the object named by this exact path, in this exact bucket, on the project's origin".
// The address is normalised here with Node's own WHATWG URL parser (`node:url`), not with the global URL: jest-expo
// replaces the global with a JavaScript polyfill, also under the node environment. Deno's URL follows the same
// standard as Node's. The code under test therefore runs its own address check on the polyfill in this file; the
// same matrix and the random mix were also run by QA in plain Node 22 (native URL in both places), same result.
import { URL as NodeURL } from 'node:url';

import { handlePhotoZipRequest, type PhotoZipDeps, type ZipPhoto } from './homework-photos-zip';
import { downloadObject } from './storage-download';
import { storagePathProblem } from './storage-path';

const KEY = 'sb_secret_QA-SERVICE-KEY-must-never-show';
const ORIGIN = 'https://proj.supabase.co';
const U = '11111111-1111-4111-8111-111111111111';
const H = '22222222-2222-4222-8222-222222222222';
const IN = `${U}/${H}/`;

type Outcome = { sent: string[]; raw: string[]; logs: string[]; result: 'null' | 'bytes' | 'threw'; error: string };

/** Runs downloadObject over a fake Storage that records the address as fetch would really send it. */
async function attempt(bucket: string, path: unknown, baseUrl = ORIGIN): Promise<Outcome> {
  const out: Outcome = { sent: [], raw: [], logs: [], result: 'null', error: '' };
  try {
    const data = await downloadObject(
      {
        baseUrl,
        key: KEY,
        fetch: async (url) => {
          out.raw.push(url);
          out.sent.push(new NodeURL(url).href);
          return new Response(new TextEncoder().encode('bytes'), { status: 200 });
        },
        log: (line) => out.logs.push(line),
      },
      bucket,
      path as string,
    );
    out.result = data === null ? 'null' : 'bytes';
  } catch (e) {
    out.result = 'threw';
    out.error = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  return out;
}

/**
 * The invariant. Either nothing was sent, or exactly one request was sent whose normalised address is on the
 * project's origin, has no query, fragment or credentials, and whose path is the bucket prefix followed by exactly
 * the parts of `path` (each one decoding back to the stored text). Answers a description of the breach, or ''.
 */
function breach(bucket: string, path: unknown, o: Outcome): string {
  if (o.sent.length === 0) return '';
  if (o.sent.length > 1) return `more than one request: ${o.sent.join(' , ')}`;
  if (typeof path !== 'string') return `a request for something that is not a text: ${o.sent[0]}`;
  const sent = new NodeURL(o.sent[0]);
  const prefix = `/storage/v1/object/${bucket}/`;
  if (sent.origin !== ORIGIN) return `origin ${sent.origin}`;
  if (sent.username || sent.password || sent.search || sent.hash) return `credentials, query or fragment: ${sent.href}`;
  if (!sent.pathname.startsWith(prefix)) return `outside the bucket: ${sent.pathname}`;
  const parts = sent.pathname.slice(prefix.length).split('/');
  const wanted = path.split('/');
  if (parts.length !== wanted.length) return `${wanted.length} parts became ${parts.length}: ${sent.pathname}`;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === '' || parts[i] === '.' || parts[i] === '..') return `an empty or dot part was sent: ${sent.pathname}`;
    if (decodeURIComponent(parts[i]) !== wanted[i]) return `part ${i} is not the stored name: ${sent.pathname}`;
  }
  return '';
}

/** Inputs that must make NO request at all. */
const NO_REQUEST: Record<string, string[]> = {
  'dot and dot-dot parts anywhere': [
    '..', '.', '../x', './x', `${IN}..`, `${IN}.`, `${IN}../1.jpg`, `${IN}./1.jpg`, `${IN}a/../1.jpg`, `${IN}a/./1.jpg`,
    `${U}/../${H}/1.jpg`, `../${IN}1.jpg`, `${IN}../../../${U}/other/1.jpg`, `${IN}../../../../materials/x.pdf`,
    `${IN}../../../../../../auth/v1/admin/users`, `${IN}../../../../../../rest/v1/profiles?select=*`,
    `${IN}../../../../../../functions/v1/delete-account`,
  ],
  'encoded dots, slashes and backslashes, in any letter case': [
    `${IN}%2e%2e/x`, `${IN}%2E%2e/x`, `${IN}%2e%2E/x`, `${IN}%2E%2E/x`, `${IN}.%2e/x`, `${IN}%2e./x`, `${IN}%2e/x`,
    `${IN}..%2f..%2fx`, `${IN}..%2F..%2Fx`, `${IN}..%5c..%5cx`, `${IN}..%5C..%5Cx`, `${IN}a%2fb.jpg`, `${IN}a%5cb.jpg`,
    `${IN}a%2eb.jpg`, `%2e%2e`, `%2f`, `${IN}%2e%2e%2f%2e%2e%2fx`,
  ],
  'backslashes': [`${IN}..\\..\\x`, `${IN}a\\b.jpg`, `\\\\evil.example\\x`, `${IN}\\`, `..\\x`, `${U}\\${H}\\1.jpg`],
  'a leading slash, a double slash, a trailing slash, an empty path': [
    `/${IN}1.jpg`, '/', '//', `${U}//${H}/1.jpg`, `${IN}/1.jpg`, `${IN}`, `${IN}a/`, '', `${IN}1.jpg/`,
  ],
  'control characters (URL parsing drops tab, CR and LF, so these could turn into dot parts)': [
    `${IN}.\t./x`, `${IN}.\n./x`, `${IN}.\r./x`, `${IN}\t../x`, `${IN}..\n/x`, `${IN}a\u0000b`, `${IN}..\u0000/x`,
    `${IN}a\u0001b`, `${IN}a\u000bb`, `${IN}a\u000cb`, `${IN}a\u001bb`, `${IN}a\u001fb`, `${IN}a\u007fb`,
    `${IN}a\u0080b`, `${IN}a\u0085b`, `${IN}a\u009fb`, `${IN}. ./x`, `${IN}. ./x`, `\t${IN}1.jpg`,
    `${IN}1.jpg\r\nhost: evil.example`,
  ],
  'an absolute URL, or a part that starts with //': [
    'https://evil.example/x', `${IN}https://evil.example/x`, '//evil.example/x', `${U}//evil.example/x`,
    'file:///etc/passwd', 'HTTPS://EVIL.EXAMPLE/x', `${IN}//evil.example`,
  ],
  'things that are not a text': [null, undefined, 0, 5, {}, [], ['a/b'], { toString: () => 'a/b' }] as unknown as string[],
};

/** Inputs that may be requested, but only as that literal object name inside the bucket (checked by `breach`). */
const ONLY_AS_A_NAME: Record<string, string[]> = {
  'double and triple encoding (the % itself is encoded once more, so no server-side decode makes a dot of it)': [
    `${IN}%252e%252e/x`, `${IN}%252E%252E/x`, `${IN}%25252e%25252e/x`, `${IN}%252f..%252f`, `${IN}%255c`, `${IN}%00`,
    `${IN}.%09./x`, `${IN}.%0a./x`, `${IN}.%0d./x`, `${IN}%c0%ae%c0%ae/x`, `${IN}%u002e%u002e/x`, `${IN}%`, `${IN}%2`,
    `${IN}%zz`, `${IN}%ef%bc%8e%ef%bc%8e/x`,
  ],
  'Unicode look-alikes and their NFKC forms (sent as their own UTF-8 bytes, never folded to . or /)': [
    `${IN}．．/x`, `${IN}．/x`, `${IN}..／..／x`, `${IN}..∕..∕x`, `${IN}..⁄x`,
    `${IN}․․/x`, `${IN}․/x`, `${IN}‥/x`, `${IN}…/x`, `${IN}..＼..`, `${IN}％2e％2e/x`,
    `${IN}﹒﹒/x`, `${IN}。。/x`, `${IN}｡｡/x`, `${IN}.​./x`, `${IN}.﻿./x`,
    `${IN}.­./x`, `${IN} ../x`, `${IN}‮../x`, `${IN}.̇/x`, `${IN}．．`.normalize('NFKC') + 'a',
  ],
  'query, fragment, parameter, userinfo and port characters': [
    `${IN}1.jpg?download=1`, `${IN}1.jpg?x=/../../y`, `${IN}1.jpg#frag`, `${IN}#`, `${IN}?`, `${IN}..;/..;/x`,
    `${IN}1.jpg;v=1`, `${IN};`, `${IN}@evil.example/x`, 'evil@evil.example/x', `user:pw@evil.example/x`,
    `${IN}a:80/x`, ':8443/x', 'javascript:alert(1)/x', 'data:text/plain,x', '@', ':', `evil.example:443/x`,
    `${IN}[::1]/x`, `${IN}a|b`, `${IN}a^b`, `${IN}{a}`, `${IN}<a>`, `${IN}"a"`, `${IN}a\`b`,
  ],
  'names that only look like dot parts': [`${IN}.../x`, `${IN}..a/x`, `${IN}a../x`, `${IN}. ./x`, `${IN} ../x`, `${IN}.. /x`, `${IN}.a`, `${IN}..jpg`],
};

/** Names that must keep working, with the exact address path each is fetched at. */
const MUST_WORK: [string, string][] = [
  [`${IN}1.jpg`, `${IN}1.jpg`],
  [`${IN}file.pdf`, `${IN}file.pdf`],
  [`${IN}my.file.v2.jpg`, `${IN}my.file.v2.jpg`],
  [`${IN}Домашняя работа 1.jpg`, `${IN}${encodeURIComponent('Домашняя работа 1.jpg')}`],
  [`${IN}a b  c.jpg`, `${IN}a%20b%20%20c.jpg`],
  [`${IN}a+b.jpg`, `${IN}a%2Bb.jpg`],
  [`${IN}a&b=c.jpg`, `${IN}a%26b%3Dc.jpg`],
  [`${IN}it's.jpg`, `${IN}it's.jpg`],
  [`${IN}photo (2).jpg`, `${IN}photo%20(2).jpg`],
  [`${IN}📚 дз ✅.jpg`, `${IN}${encodeURIComponent('📚 дз ✅.jpg')}`],
  [`${IN}100% done.jpg`, `${IN}100%25%20done.jpg`],
  [`${IN}sub/folder/1.jpg`, `${IN}sub/folder/1.jpg`],
  [`${IN}қазақша әріптер.jpg`, `${IN}${encodeURIComponent('қазақша әріптер.jpg')}`],
];

describe('ARU-216 QA: no input makes a request outside the intended object', () => {
  for (const [group, paths] of Object.entries(NO_REQUEST)) {
    it.each(paths.map((p) => [p]))(`${group}: %j makes no request`, async (path) => {
      for (const bucket of ['homework', 'homework-files']) {
        const o = await attempt(bucket, path);
        expect(o.sent).toEqual([]);
        expect(o.result).toBe('null');
        // The refusal is logged with the bucket and a fixed reason: no key and nothing of the path.
        expect(o.logs).toHaveLength(1);
        expect(o.logs[0]).toMatch(new RegExp(`^storage path refused \\(${bucket}\\): [a-z, ]+$`));
      }
    });
  }

  for (const [group, paths] of Object.entries(ONLY_AS_A_NAME)) {
    it.each(paths.map((p) => [p]))(`${group}: %j is asked for only as that name inside the bucket`, async (path) => {
      for (const bucket of ['homework', 'homework-files']) {
        const o = await attempt(bucket, path);
        expect(breach(bucket, path, o)).toBe('');
        expect(o.logs.join('\n')).not.toContain(KEY);
      }
    });
  }

  it.each(MUST_WORK)('%j still works and is fetched at %s', async (path, at) => {
    const o = await attempt('homework', path);
    expect(o.result).toBe('bytes');
    expect(o.logs).toEqual([]);
    expect(o.sent).toEqual([`${ORIGIN}/storage/v1/object/homework/${at}`]);
    // What is handed to fetch is already the normalised address: fetch changes nothing.
    expect(o.raw).toEqual(o.sent);
    expect(breach('homework', path, o)).toBe('');
  });

  it('a lone surrogate (not valid text; Postgres cannot store one) makes no request', async () => {
    for (const path of [`${IN}a\ud800b.jpg`, `${IN}\udc00`, `${IN}..\ud800/x`]) {
      expect((await attempt('homework', path)).sent).toEqual([]);
    }
  });

  it('very long paths stay inside the bucket (long name, deep path, many refused parts)', async () => {
    const longName = `${IN}${'a'.repeat(200_000)}.jpg`;
    const o1 = await attempt('homework', longName);
    expect(o1.result).toBe('bytes');
    expect(breach('homework', longName, o1)).toBe('');
    // 50 000 folders deep: requested inside the bucket in Node and Deno. Under Jest's URL polyfill the address check
    // can't parse an address this deep and refuses it, which is the safe side; either way nothing leaves the bucket.
    const deep = `${IN}${'a/'.repeat(50_000)}1.jpg`;
    const o2 = await attempt('homework', deep);
    expect(o2.result).not.toBe('threw');
    expect(breach('homework', deep, o2)).toBe('');
    for (const path of [`${IN}${'../'.repeat(50_000)}x`, `${IN}${'a/'.repeat(50_000)}../x`, `${IN}${'%2e'.repeat(100_000)}`]) {
      const o = await attempt('homework', path);
      expect(o.sent).toEqual([]);
      // The log line stays short however long the path is.
      expect(o.logs.join('').length).toBeLessThan(100);
    }
  });

  it('a bucket value that could move the request makes no request; any other is one encoded part', async () => {
    const path = `${IN}1.jpg`;
    for (const bucket of ['', '.', '..', '../auth', 'a/b', 'homework/', '/homework', 'homework/../materials', '%2e%2e',
      'homework%2f..', 'homework\\', '//evil.example', 'https://evil.example', 'homework\n', 'home\twork', '\u0000']) {
      expect((await attempt(bucket, path)).sent).toEqual([]);
    }
    // Not one of the two fixed buckets, and not refused: still exactly one part under /storage/v1/object/ on the
    // project's origin. (The callers pass only 'homework' or 'homework-files'; nothing a user sends chooses it.)
    for (const bucket of ['homework?x=1', 'homework#', '@evil.example', ':8080', 'evil.example:443', 'a b', 'ведро', '...']) {
      const o = await attempt(bucket, path);
      expect(o.sent).toHaveLength(1);
      const sent = new NodeURL(o.sent[0]);
      expect(sent.origin).toBe(ORIGIN);
      expect(sent.search + sent.hash + sent.username + sent.password).toBe('');
      const parts = sent.pathname.split('/');
      expect(parts.slice(0, 4)).toEqual(['', 'storage', 'v1', 'object']);
      expect(decodeURIComponent(parts[4])).toBe(bucket);
      expect(parts.slice(5).join('/')).toBe(path);
    }
  });

  it('random mixes of every dangerous piece: 30 000 paths, none leaves its object', async () => {
    const pieces = ['..', '.', '', '/', '//', '\\', '%2e', '%2E', '%2f', '%5c', '%252e', '%25', '%', '\t', '\n', '\r',
      '\u0000', '\u007f', '\u0085', ' ', '．', '／', '∕', '․', '​', '?', '#', ';', '@', ':',
      'https:', 'evil.example', 'a', '1.jpg', ' ', '+', '&', "'", '(', ')', 'я', '📚', U, H, 'auth', 'v1', 'storage', 'object'];
    // A fixed seed, so a failure can be repeated.
    let seed = 216_191;
    const next = (n: number) => {
      seed = (Math.imul(seed, 1_103_515_245) + 12_345) >>> 0;
      return seed % n;
    };
    const broken: string[] = [];
    let requested = 0;
    for (let i = 0; i < 30_000; i++) {
      let path = next(3) === 0 ? IN : '';
      for (let n = 1 + next(8); n > 0; n--) path += pieces[next(pieces.length)] + (next(2) ? '/' : '');
      const bucket = next(2) ? 'homework' : 'homework-files';
      const o = await attempt(bucket, path);
      const why = breach(bucket, path, o) || (o.result === 'threw' ? o.error : '');
      // A path the check calls safe is requested, and one it refuses is not: no third outcome.
      if (!why && (storagePathProblem(path) === null) !== (o.sent.length === 1)) broken.push(`${JSON.stringify(path)}: check and request disagree`);
      if (why) broken.push(`${JSON.stringify(path)}: ${why}`);
      if (o.logs.join('\n').includes(KEY)) broken.push(`${JSON.stringify(path)}: the key is in a log line`);
      requested += o.sent.length;
    }
    expect(broken.slice(0, 5)).toEqual([]);
    // The mix is not all refusals: a fair share of the paths are really requested.
    expect(requested).toBeGreaterThan(300);
  });
});

describe('ARU-216 QA: nothing a user wrote, and no key, comes out of a refusal', () => {
  const FN = `${ORIGIN}/functions/v1/homework-photos-zip`;
  const MARK = 'USER-TEXT-9f3c';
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
    size: 1000,
  });

  function zipWorld(rows: ZipPhoto[], streamed: boolean) {
    const sent: string[] = [];
    const logs: string[] = [];
    let link: { userId: string; homeworkIds: string[]; photoPaths: string[] } | null = null;
    const d: PhotoZipDeps = {
      userFromToken: async () => ({ id: U }),
      photosFor: async () => rows,
      saveLink: async (l) => {
        link = { userId: l.userId, homeworkIds: l.homeworkIds, photoPaths: l.photoPaths };
      },
      claimLink: async () => link,
      download: (path, kind, size) =>
        downloadObject(
          {
            baseUrl: ORIGIN,
            key: KEY,
            fetch: async (url) => {
              sent.push(new NodeURL(url).href);
              return new Response(new TextEncoder().encode(`<${new NodeURL(url).pathname}>`), { status: 200 });
            },
            log: (line) => logs.push(line),
          },
          kind === 'pdf' ? 'homework-files' : 'homework',
          path,
          size,
        ),
      zip: streamed ? undefined : (files) => new TextEncoder().encode(files.map((f) => new TextDecoder().decode(f.data)).join('\n')),
      newToken: () => 'tok',
      hash: async (t) => `hash:${t}`,
      functionUrl: FN,
      now: () => new Date('2026-11-08T10:00:00Z'),
      log: (line) => logs.push(line),
    };
    const run = async () => {
      const made = await handlePhotoZipRequest(new Request(FN, { method: 'POST', headers: { authorization: 'Bearer jwt' }, body: '{}' }), d);
      const madeText = await made.text();
      const res = await handlePhotoZipRequest(new Request(JSON.parse(madeText).url), d);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const headers = [...made.headers, ...res.headers].flat().join('\n');
      return { status: res.status, body: new TextDecoder('latin1').decode(bytes), bytes, madeText, headers };
    };
    return { sent, logs, run };
  }

  // One of every kind of path the database may still hold: saved before 0085 (dot parts), or not refused by it at
  // all (%2e / %2f / %5c, U+2028), each carrying text a user chose.
  const BAD_ROWS = [
    `${U}/h/../../../${MARK}/1.jpg`,
    `${U}/h/%2e%2e/%2e%2e/${MARK}.jpg`,
    `${U}/h/a%2f${MARK}`,
    `${U}/h/a%5C${MARK}`,
    `${U}/h/${MARK} .jpg`,
    `${U}/h/${MARK}\r\nx-injected: 1`,
    `${U}/h//${MARK}`,
    `/${U}/h/${MARK}`,
    `${U}/h/${MARK}\\..\\x`,
  ];

  it.each([[false], [true]])('a ZIP with every kind of bad stored path between good files (streamed: %s): only the good files, in order', async (streamed) => {
    const rows: ZipPhoto[] = [row(1, `${U}/h1/1.jpg`)];
    BAD_ROWS.forEach((p, i) => rows.push(row(10 + i, p, i % 2 ? 'pdf' : 'photo')));
    rows.push(row(50, `${U}/h50/Фото (2).jpg`), row(51, `${U}/h51/file.pdf`, 'pdf'));
    const w = zipWorld(rows, streamed);
    const r = await w.run();
    expect(r.status).toBe(200);
    expect(w.sent).toEqual([
      `${ORIGIN}/storage/v1/object/homework/${U}/h1/1.jpg`,
      `${ORIGIN}/storage/v1/object/homework/${U}/h50/${encodeURIComponent('Фото (2).jpg')}`,
      `${ORIGIN}/storage/v1/object/homework-files/${U}/h51/file.pdf`,
    ]);
    for (const good of w.sent) expect(r.body).toContain(`<${new NodeURL(good).pathname}>`);
    if (streamed) expect(new DataView(r.bytes.buffer, r.bytes.byteOffset + r.bytes.byteLength - 22).getUint16(10, true)).toBe(3);
    // One short line per refused file; no key and no user text in any log line, header or body.
    const refusals = w.logs.filter((l) => l.startsWith('storage path refused'));
    expect(refusals).toHaveLength(BAD_ROWS.length);
    for (const line of refusals) expect(line).toMatch(/^storage path refused \(homework(-files)?\): [a-z, ]+$/);
    const out = [...w.logs, r.madeText, r.headers, r.body].join('\n');
    expect(out).not.toContain(KEY);
    expect([...w.logs, r.madeText, r.headers].join('\n')).not.toContain(MARK);
  });

  it('a user whose every file is refused gets 410, and the next user is served as usual', async () => {
    const mine = zipWorld(BAD_ROWS.map((p, i) => row(i, p)), true);
    const r = await mine.run();
    expect(r.status).toBe(410);
    expect(mine.sent).toEqual([]);
    expect([r.body, r.headers, ...mine.logs].join('\n')).not.toContain(MARK);
    expect([r.body, r.headers, ...mine.logs].join('\n')).not.toContain(KEY);
    // Nothing is kept between requests: another user's ZIP is not affected by the refusals before it.
    const other = zipWorld([row(1, `${U}/h1/1.jpg`), row(2, `${U}/h2/2.jpg`)], true);
    const r2 = await other.run();
    expect(r2.status).toBe(200);
    expect(other.sent).toHaveLength(2);
    expect(other.logs.filter((l) => l.startsWith('storage path refused'))).toEqual([]);
  });

  it('a Storage error for a good path is thrown without the key', async () => {
    let error = '';
    try {
      await downloadObject(
        { baseUrl: ORIGIN, key: KEY, fetch: async () => new Response('{"message":"boom"}', { status: 500 }) },
        'homework',
        `${IN}1.jpg`,
      );
    } catch (e) {
      error = String(e);
    }
    expect(error).toContain('storage 500');
    expect(error).not.toContain(KEY);
  });
});
