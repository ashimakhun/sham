/**
 * @jest-environment node
 */
// ARU-192 AC 8 / AC 9: homework PDFs in the ZIP and the daily job. A ZIP part holds at most 50 files and 50 MB of PDFs
// (ARU-212: it was 100 MB; one split, shared by the app and the function); the GET streams the ZIP, one file at a time; a PDF is
// named like its homework's photos with ".pdf" and comes from the homework-files bucket; the daily job sweeps PDFs too.
import { zipEntries } from '../../../src/lib/photoRetention';
import type { Homework } from '../../../src/lib/types';
import { handlePhotoZipRequest, pickPhotos, type PhotoZipDeps, zipFileNames, type ZipPhoto } from './homework-photos-zip';
import { handlePhotoDeletionRequest, type DuePhoto, type PhotoDeletionDeps } from './photo-deletion';
import { PDF_ZIP_MAX_BYTES, PHOTO_ZIP_MAX, splitZipParts } from './zip-parts';
import { crc32, zipStream } from './zip-stream';

const MB = 1024 * 1024;
const FN = 'https://x.supabase.co/functions/v1/homework-photos-zip';

/** Homework n's row: a PDF of `pdfMb` MB, or one photo. Sent on day n so the order is fixed. */
const row = (n: number, pdfMb?: number, over: Partial<ZipPhoto> = {}): ZipPhoto => ({
  homework_id: `h${String(n).padStart(3, '0')}`,
  photo_path: pdfMb ? `u-me/h${n}/file.pdf` : `u-me/h${n}/1.jpg`,
  course_id: 'A',
  course_title: 'Algebra',
  homework_title: `Homework ${n}`,
  assignment_title: `Assignment ${n}`,
  sent_at: new Date(Date.UTC(2026, 9, 1) + n * 60_000).toISOString(),
  position: 1,
  photo_count: 1,
  kind: pdfMb ? 'pdf' : 'photo',
  size: pdfMb ? pdfMb * MB : 300_000,
  ...over,
});
/** The same homework as the app has it (stored: a signed link). */
const asHomework = (r: ZipPhoto): Homework => ({
  id: r.homework_id,
  studentId: 'u-me',
  courseId: r.course_id,
  title: r.homework_title,
  description: '',
  status: 'checked',
  createdAt: r.sent_at,
  ...(r.kind === 'pdf'
    ? { pdf: { path: r.photo_path, name: 'Essay.pdf', size: Number(r.size), url: `https://s/${r.photo_path}` } }
    : { photos: [{ path: r.photo_path, url: `https://s/${r.photo_path}` }] }),
});

describe('AC 9: the split', () => {
  // AC 9 as revised by ARU-212: 50 MB of PDFs per part. 3 × 25 MB + 10 photos are 2 parts (2 PDFs, then 1 PDF and the
  // 10 photos, in the existing order); 5 PDFs are 3 parts of 2, 2 and 1. The app (zipEntries) and the function
  // (pickPhotos) give the same parts.
  it('3 × 25 MB PDFs + 10 photos: 2 parts; 5 PDFs + 10 photos: 3 parts; the app and the function agree', () => {
    const list = [row(1, 25), row(2, 25), row(3, 25), ...Array.from({ length: 10 }, (_, i) => row(10 + i))];
    const two = splitZipParts(list);
    expect(two.map((p) => p.length)).toEqual([2, 11]);
    expect(two[0].map((p) => p.kind)).toEqual(['pdf', 'pdf']);
    expect(two[1].map((p) => p.kind)).toEqual(['pdf', ...Array.from({ length: 10 }, () => 'photo')]);
    expect(pickPhotos(list)).toBeNull();
    expect(pickPhotos(list, 'A', 1)).toEqual(two[0]);
    expect(pickPhotos(list, 'A', 2)).toEqual(two[1]);
    const more = [...list, row(30, 25), row(31, 25)];
    const parts = splitZipParts(more);
    expect(parts.map((p) => p.length)).toEqual([2, 12, 1]);
    expect(pickPhotos(more)).toBeNull();
    expect(pickPhotos(more, 'A', 1)).toEqual(parts[0]);
    expect(pickPhotos(more, 'A', 2)).toEqual(parts[1]);
    expect(pickPhotos(more, 'A', 3)).toEqual(parts[2]);
    expect(pickPhotos(more, 'A', 4)).toBeNull();
    expect(zipEntries(more.map(asHomework), () => 'Algebra').map((e) => [e.part, e.parts, e.count, !!e.pdf])).toEqual([
      [1, 3, 2, true],
      [2, 3, 12, true],
      [3, 3, 1, true],
    ]);
  });

  it('ARU-212: five 25 MB PDFs are parts of 2, 2 and 1; 20 + 20 + 20 MB are 2 parts; 2 × 25 MB are one', () => {
    const five = [1, 2, 3, 4, 5].map((n) => row(n, 25));
    expect(splitZipParts(five).map((p) => p.length)).toEqual([2, 2, 1]);
    expect(zipEntries(five.map(asHomework), () => 'Algebra').map((e) => [e.part, e.parts, e.count, !!e.pdf])).toEqual([
      [1, 3, 2, true],
      [2, 3, 2, true],
      [3, 3, 1, true],
    ]);
    expect(splitZipParts([row(1, 20), row(2, 20), row(3, 20)]).map((p) => p.length)).toEqual([2, 1]);
    expect(splitZipParts([row(1, 25), row(2, 25)]).map((p) => p.length)).toEqual([2]);
  });

  it('60 photos: parts of 50 and 10, as before', () => {
    const list = Array.from({ length: 60 }, (_, i) => row(i));
    expect(splitZipParts(list).map((p) => p.length)).toEqual([50, 10]);
    expect(zipEntries(list.map(asHomework), () => 'Algebra').map((e) => [e.count, e.pdf])).toEqual([
      [50, undefined],
      [10, undefined],
    ]);
  });

  it('photos never count toward the PDF budget; a part closes before the PDF that would break it', () => {
    expect(PHOTO_ZIP_MAX).toBe(50);
    // ARU-212: 50 MB (it was 100 MB).
    expect(PDF_ZIP_MAX_BYTES).toBe(50 * MB);
    const big = Array.from({ length: 49 }, (_, i) => ({ kind: 'photo', size: 9 * MB, i }));
    expect(splitZipParts(big)).toHaveLength(1);
    // 2 PDFs and 48 photos of any size: one part (the worst case the function serves).
    expect(splitZipParts([{ kind: 'pdf', size: 25 * MB }, { kind: 'pdf', size: 25 * MB }, ...big.slice(0, 48)])).toHaveLength(1);
    expect(splitZipParts([{ kind: 'pdf', size: 30 * MB }, { kind: 'pdf', size: 21 * MB }]).map((p) => p.length)).toEqual([1, 1]);
    expect(splitZipParts([{ kind: 'pdf', size: 30 * MB }, { kind: 'pdf', size: 20 * MB }]).map((p) => p.length)).toEqual([2]);
    expect(splitZipParts([{ kind: 'pdf', size: 30 * MB }, { kind: 'pdf', size: 20 * MB + 1 }]).map((p) => p.length)).toEqual([1, 1]);
    expect(splitZipParts([])).toEqual([]);
  });

  it('a single ZIP is offered only when everything fits one part', () => {
    // ARU-212: at most 50 files and 50 MB of PDFs.
    expect(pickPhotos([row(1, 25), row(2, 25)])).toHaveLength(2);
    expect(pickPhotos([row(1, 25), row(2, 25), row(5)])).toHaveLength(3);
    expect(pickPhotos([row(1, 25), row(2, 25), ...Array.from({ length: 48 }, (_, i) => row(10 + i))])).toHaveLength(50);
    expect(pickPhotos([row(1, 25), row(2, 25), ...Array.from({ length: 49 }, (_, i) => row(10 + i))])).toBeNull();
    expect(pickPhotos([row(1, 25), row(2, 25), row(5, 1)])).toBeNull();
    expect(pickPhotos([row(1, 20), row(2, 20), row(3, 20)])).toBeNull();
  });
});

describe('AC 9: names', () => {
  it('a PDF is named like the homework\'s photos with .pdf, and a clash gets (2)', () => {
    expect(
      zipFileNames([
        row(1, 2, { assignment_title: 'Essay', sent_at: '2026-10-05T10:00:00Z' }),
        row(2, 2, { assignment_title: 'Essay', sent_at: '2026-10-05T11:00:00Z' }),
        row(3, undefined, { assignment_title: 'Essay', sent_at: '2026-10-05T12:00:00Z' }),
      ]),
    ).toEqual(['Algebra - Essay - 2026-10-05.pdf', 'Algebra - Essay - 2026-10-05 (2).pdf', 'Algebra - Essay - 2026-10-05 (3).jpg']);
  });
});

/** Reads a stored ZIP back: each entry's name and bytes, checking signatures, sizes and CRCs. */
function unzip(bytes: Uint8Array) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = bytes.byteLength - 22;
  expect(v.getUint32(eocd, true)).toBe(0x06054b50);
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const out: { name: string; data: Uint8Array }[] = [];
  for (let i = 0; i < count; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50);
    const crc = v.getUint32(p + 16, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const offset = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    expect(v.getUint32(offset, true)).toBe(0x04034b50);
    expect(v.getUint16(offset + 8, true)).toBe(0); // stored
    const start = offset + 30 + v.getUint16(offset + 26, true);
    const data = bytes.subarray(start, start + size);
    expect(crc32(data)).toBe(crc);
    out.push({ name, data });
    p += 46 + nameLen;
  }
  return out;
}

async function readAll(stream: ReadableStream<Uint8Array>) {
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
  }
  const all = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.byteLength;
  }
  return all;
}

describe('AC 9: the streamed ZIP', () => {
  it('crc32 matches the known value', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('writes a valid stored ZIP with UTF-8 names', async () => {
    const files = [
      { name: 'Алгебра - Эссе - 2026-10-05.pdf', data: new TextEncoder().encode('%PDF-1.7 hello') },
      { name: 'Algebra - x - 2026-10-05.jpg', data: new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]) },
    ];
    const entries = unzip(await readAll(zipStream(files)));
    expect(entries.map((e) => e.name)).toEqual(files.map((f) => f.name));
    expect(entries.map((e) => [...e.data])).toEqual(files.map((f) => [...f.data]));
  });

  it('asks for the next file only after the previous one was read: one file in memory at a time', async () => {
    let made = 0;
    let read = 0;
    let most = 0;
    async function* files() {
      for (let i = 0; i < 5; i++) {
        made++;
        most = Math.max(most, made - read);
        yield { name: `${i}.pdf`, data: new Uint8Array(1000).fill(i) };
      }
    }
    const reader = zipStream(files()).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // The data chunk of a file is exactly its 1000 bytes.
      if (value.byteLength === 1000) read++;
    }
    expect(made).toBe(5);
    expect(most).toBe(1);
  });

  // ARU-212: a part now holds at most 50 MB of PDFs; 100 MB is kept here as the harder case.
  it('analysis note 3: CRC-32 over 100 MB (twice a part\'s PDF budget) stays well within the Edge Function CPU limit', () => {
    const data = new Uint8Array(100 * MB);
    for (let i = 0; i < data.length; i += 4096) data[i] = i & 0xff;
    const t0 = Date.now();
    crc32(data);
    const ms = Date.now() - t0;
    // eslint-disable-next-line no-console
    console.log(`crc32 of 100 MB: ${ms} ms`);
    expect(ms).toBeLessThan(2000);
  });
});

type Link = { tokenHash: string; userId: string; homeworkIds: string[]; photoPaths: string[]; used?: boolean };

function setup(rows: ZipPhoto[], missing: string[] = []) {
  const links: Link[] = [];
  const downloads: [string, string | undefined][] = [];
  const sizes: (number | null | undefined)[] = [];
  let n = 0;
  const d: PhotoZipDeps = {
    userFromToken: async () => ({ id: 'u-me' }),
    photosFor: async () => rows,
    saveLink: async (l) => {
      links.push({ ...l });
    },
    claimLink: async (hash) => {
      const l = links.find((x) => x.tokenHash === hash && !x.used);
      if (!l) return null;
      l.used = true;
      return { userId: l.userId, homeworkIds: l.homeworkIds, photoPaths: l.photoPaths };
    },
    download: async (path, kind, size) => {
      downloads.push([path, kind]);
      sizes.push(size);
      return missing.includes(path) ? null : new TextEncoder().encode(`bytes of ${path}`);
    },
    newToken: () => `tok${++n}`,
    hash: async (t) => `hash:${t}`,
    functionUrl: FN,
    now: () => new Date('2026-11-08T10:00:00Z'),
  };
  return { d, links, downloads, sizes };
}
const post = (body: unknown = {}) =>
  new Request(FN, { method: 'POST', headers: { authorization: 'Bearer jwt-me' }, body: JSON.stringify(body) });

describe('AC 9: the function', () => {
  it('streams a ZIP with the PDF (from homework-files) and the photos; no content-length', async () => {
    const { d, downloads } = setup([row(1, 2, { assignment_title: 'Essay', sent_at: '2026-10-05T10:00:00Z' }), row(2)]);
    const { url } = await (await handlePhotoZipRequest(post(), d)).json();
    const res = await handlePhotoZipRequest(new Request(url), d);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="sham-homework-photos-2026-11-08.zip"');
    expect(res.headers.get('content-length')).toBeNull();
    const entries = unzip(new Uint8Array(await res.arrayBuffer()));
    expect(entries.map((e) => e.name)).toEqual(['Algebra - Essay - 2026-10-05.pdf', expect.stringMatching(/\.jpg$/)]);
    expect(new TextDecoder().decode(entries[0].data)).toBe('bytes of u-me/h1/file.pdf');
    expect(downloads).toEqual([
      ['u-me/h1/file.pdf', 'pdf'],
      ['u-me/h2/1.jpg', 'photo'],
    ]);
  });

  it('a link whose files are all gone answers 410; a used link too', async () => {
    const { d } = setup([row(1, 2)], ['u-me/h1/file.pdf']);
    const { url } = await (await handlePhotoZipRequest(post(), d)).json();
    expect((await handlePhotoZipRequest(new Request(url), d)).status).toBe(410);
    expect((await handlePhotoZipRequest(new Request(url), d)).status).toBe(410);
  });

  it('a missing file in the middle is left out', async () => {
    const { d } = setup([row(1, 2), row(2), row(3)], ['u-me/h2/1.jpg']);
    const { url } = await (await handlePhotoZipRequest(post(), d)).json();
    const entries = unzip(new Uint8Array(await (await handlePhotoZipRequest(new Request(url), d)).arrayBuffer()));
    expect(entries).toHaveLength(2);
  });

  it('POST without a course: one ZIP only when everything fits; otherwise by_course', async () => {
    const five = [row(1, 25), row(2, 25), row(3, 25), row(4, 25), row(5, 1)];
    const res = await handlePhotoZipRequest(post(), setup(five).d);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('by_course');
    // ARU-212 (50 MB of PDFs per part): parts of 2, 2 and 1.
    const part2 = await handlePhotoZipRequest(post({ courseId: 'A', part: 2 }), setup(five).d);
    expect((await part2.json()).count).toBe(2);
    const part3 = await handlePhotoZipRequest(post({ courseId: 'A', part: 3 }), setup(five).d);
    expect((await part3.json()).count).toBe(1);
    expect((await handlePhotoZipRequest(post({ courseId: 'A', part: 4 }), setup(five).d)).status).toBe(404);
  });

  it('ARU-212: 3 × 20 MB PDFs answer by_course; 2 × 25 MB PDFs and 48 photos are one ZIP of 50', async () => {
    const res = await handlePhotoZipRequest(post(), setup([row(1, 20), row(2, 20), row(3, 20)]).d);
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe('by_course');
    const full = [row(1, 25), row(2, 25), ...Array.from({ length: 48 }, (_, i) => row(10 + i))];
    const ok = await handlePhotoZipRequest(post(), setup(full).d);
    expect(ok.status).toBe(200);
    expect((await ok.json()).count).toBe(50);
  });

  it('ARU-212: a link made before the change, for 4 × 25 MB PDFs, still downloads all four (the GET doesn\'t split again)', async () => {
    const rows = [row(1, 25), row(2, 25), row(3, 25), row(4, 25)];
    const { d, links } = setup(rows);
    // What the 100 MB budget saved: one link holding all four paths.
    links.push({ tokenHash: 'hash:old', userId: 'u-me', homeworkIds: rows.map((r) => r.homework_id), photoPaths: rows.map((r) => r.photo_path) });
    const res = await handlePhotoZipRequest(new Request(`${FN}?token=old`), d);
    expect(res.status).toBe(200);
    const entries = unzip(new Uint8Array(await res.arrayBuffer()));
    expect(entries).toHaveLength(4);
    expect(entries.every((e) => e.name.endsWith('.pdf'))).toBe(true);
  });

  it('ARU-212: the download is told a PDF\'s stored size (to make one buffer of that size); a photo has none', async () => {
    const { d, sizes } = setup([row(1, 2), row(2), row(3, undefined, { kind: 'pdf', size: null, photo_path: 'u-me/h3/file.pdf' })]);
    const { url } = await (await handlePhotoZipRequest(post(), d)).json();
    await (await handlePhotoZipRequest(new Request(url), d)).arrayBuffer();
    expect(sizes).toEqual([2 * MB, null, null]);
  });
});

describe('AC 8: the daily job sweeps PDFs too', () => {
  function deps(pdfDue: DuePhoto[], pdfLeft: string[] = []) {
    const removed: string[][] = [];
    const marked: DuePhoto[][] = [];
    const d: PhotoDeletionDeps = {
      start: async () => ({ start_date: '2026-01-01', first_run: false }),
      leftovers: async () => [],
      due: async () => [],
      remove: async () => {},
      markRemoved: async (p) => p.length,
      pdfs: {
        leftovers: async () => pdfLeft,
        due: async () => pdfDue,
        remove: async (paths) => {
          removed.push(paths);
        },
        markRemoved: async (p) => {
          marked.push(p);
          return p.length;
        },
      },
    };
    return { d, removed, marked };
  }
  const req = () =>
    new Request('https://x/functions/v1/photo-deletion', { method: 'POST', headers: { 'x-cron-secret': 's' }, body: '{}' });

  it('removes due PDFs and leftovers, then marks them, and reports PDF counts', async () => {
    const due = [{ homework_id: 'h1', photo_path: 'u/h1/file.pdf' }];
    const { d, removed, marked } = deps(due, ['u/h9/file.pdf']);
    const report = await (await handlePhotoDeletionRequest(req(), 's', d)).json();
    expect(removed).toEqual([['u/h9/file.pdf'], ['u/h1/file.pdf']]);
    expect(marked).toEqual([due]);
    expect(report).toMatchObject({ deleted: 0, pdfs_deleted: 1, pdfs_failed: 0, pdf_leftovers_deleted: 1, pdf_leftovers_failed: 0 });
  });

  it('a failed PDF delete is counted and nothing is marked', async () => {
    const { d, marked } = deps([{ homework_id: 'h1', photo_path: 'u/h1/file.pdf' }]);
    d.pdfs!.remove = async () => {
      throw new Error('storage 500');
    };
    const report = await (await handlePhotoDeletionRequest(req(), 's', d)).json();
    expect(report).toMatchObject({ pdfs_deleted: 0, pdfs_failed: 1 });
    expect(marked).toEqual([]);
  });
});
