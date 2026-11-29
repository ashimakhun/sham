/**
 * @jest-environment node
 */
// QA ARU-192 AC 9: gaps in homework-pdf-zip.test.ts.
//   * the streamed ZIP opens in real tools (unzip, Python's zipfile), with Cyrillic names and a PDF's bytes intact;
//   * photo-only ZIPs keep their names and contents (ARU-107, ARU-191), now streamed;
//   * a link made before this change (no photo_paths) still works; HEAD doesn't use a link up;
//   * a download that fails half-way cuts the stream (edge case), and the next file is never asked for;
//   * the app's Download by course parts and the function's parts hold the same files for many mixed lists;
//   * a PDF with an unknown size, an exact 50 MB part (ARU-212: the budget was 100 MB), and one PDF over the budget.
import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

import { fitsOneZip, zipEntries } from '../../../src/lib/photoRetention';
import type { Homework } from '../../../src/lib/types';
import { handlePhotoZipRequest, LINK_EXPIRED, pickPhotos, type PhotoZipDeps, zipFileNames, type ZipPhoto } from './homework-photos-zip';
import { PDF_ZIP_MAX_BYTES, PHOTO_ZIP_MAX, splitZipParts } from './zip-parts';
import { zipStream } from './zip-stream';

const MB = 1024 * 1024;
const FN = 'https://x.supabase.co/functions/v1/homework-photos-zip';

/** One file of homework n in course `course`: a PDF of `pdfBytes`, or photo `position` of `photoCount`. */
function file(n: number, o: { pdfBytes?: number; course?: string; position?: number; photoCount?: number; title?: string } = {}): ZipPhoto {
  const id = `h${String(n).padStart(4, '0')}`;
  const pdf = o.pdfBytes !== undefined;
  return {
    homework_id: id,
    photo_path: pdf ? `u-me/${id}/file.pdf` : `u-me/${id}/${o.position ?? 1}.jpg`,
    course_id: o.course ?? 'A',
    course_title: o.course === 'B' ? 'Biology' : 'Algebra',
    homework_title: `Homework ${n}`,
    assignment_title: o.title ?? `Assignment ${n}`,
    sent_at: new Date(Date.UTC(2026, 9, 1) + n * 60_000).toISOString(),
    position: o.position ?? 1,
    photo_count: o.photoCount ?? 1,
    kind: pdf ? 'pdf' : 'photo',
    size: pdf ? o.pdfBytes : null,
  };
}
/** The server's rows as the app's homework list (stored files have a signed link). */
function asHomework(rows: ZipPhoto[]): Homework[] {
  const by = new Map<string, ZipPhoto[]>();
  for (const r of rows) by.set(r.homework_id, [...(by.get(r.homework_id) ?? []), r]);
  return [...by.values()].map((rs): Homework => ({
    id: rs[0].homework_id,
    studentId: 'u-me',
    courseId: rs[0].course_id,
    title: rs[0].homework_title,
    description: '',
    status: 'checked',
    createdAt: rs[0].sent_at,
    ...(rs[0].kind === 'pdf'
      ? { pdf: { path: rs[0].photo_path, name: 'E.pdf', size: Number(rs[0].size), url: 'https://s/x' } }
      : { photos: rs.map((r) => ({ path: r.photo_path, url: 'https://s/x' })) }),
  }));
}

type Link = { tokenHash: string; userId: string; homeworkIds: string[]; photoPaths: string[] | null; used?: boolean };
function setup(rows: ZipPhoto[], bytes: (path: string) => Uint8Array | null | Error = (p) => new TextEncoder().encode(`bytes of ${p}`)) {
  const links: Link[] = [];
  const downloads: string[] = [];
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
    download: async (path) => {
      downloads.push(path);
      const b = bytes(path);
      if (b instanceof Error) throw b;
      return b;
    },
    newToken: () => `tok${++n}`,
    hash: async (t) => `hash:${t}`,
    functionUrl: FN,
    now: () => new Date('2026-11-08T10:00:00Z'),
  };
  return { d, links, downloads };
}
const post = (body: unknown = {}) =>
  new Request(FN, { method: 'POST', headers: { authorization: 'Bearer jwt-me' }, body: JSON.stringify(body) });
async function linkFor(d: PhotoZipDeps, body: unknown = {}) {
  const res = await handlePhotoZipRequest(post(body), d);
  expect(res.status).toBe(200);
  return (await res.json()) as { url: string; count: number };
}

function have(tool: string) {
  try {
    execFileSync('which', [tool], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

describe('QA AC 9: the streamed ZIP in real tools', () => {
  const pdfBytes = new Uint8Array(300_000).map((_, i) => (i * 31) & 255);
  pdfBytes.set(new TextEncoder().encode('%PDF-1.7\n'));
  const rows = [
    file(1, { pdfBytes: pdfBytes.byteLength, title: 'Эссе: «Война и мир»' }),
    file(2, { position: 1, photoCount: 2 }),
    file(2, { position: 2, photoCount: 2 }),
  ];
  let dir = '';
  let zipPath = '';
  beforeAll(async () => {
    const { d } = setup(rows, (p) => (p.endsWith('.pdf') ? pdfBytes : new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])));
    const res = await handlePhotoZipRequest(new Request((await linkFor(d)).url), d);
    dir = mkdtempSync(join(tmpdir(), 'qa192-zip-'));
    zipPath = join(dir, 'out.zip');
    writeFileSync(zipPath, new Uint8Array(await res.arrayBuffer()));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  (have('unzip') ? it : it.skip)('unzip -t finds no errors in the 3 files', () => {
    const out = execFileSync('unzip', ['-t', zipPath], { encoding: 'utf8' });
    expect(out).toMatch(/No errors detected/);
    expect(out.match(/\bOK\b/g)).toHaveLength(3);
  });

  (have('python3') ? it : it.skip)('Python reads the Cyrillic PDF name and the PDF byte for byte', () => {
    const script =
      'import sys, zipfile, hashlib, json\n' +
      'z = zipfile.ZipFile(sys.argv[1])\n' +
      'assert z.testzip() is None\n' +
      'print(json.dumps([[i.filename, i.file_size, i.compress_type, hashlib.sha256(z.read(i)).hexdigest()] for i in z.infolist()]))\n';
    const list = JSON.parse(execFileSync('python3', ['-I', '-c', script, zipPath], { encoding: 'utf8' })) as [string, number, number, string][];
    const sha = require('crypto').createHash('sha256').update(pdfBytes).digest('hex');
    expect(list.map((e) => e[0])).toEqual([
      'Algebra - Эссе «Война и мир» - 2026-10-01.pdf',
      'Algebra - Assignment 2 - 2026-10-01 1.jpg',
      'Algebra - Assignment 2 - 2026-10-01 2.jpg',
    ]);
    expect(list[0].slice(1)).toEqual([pdfBytes.byteLength, 0, sha]); // stored (0), not recompressed
  });
});

describe('QA AC 9: photo-only ZIPs and older links are unchanged', () => {
  it('60 photos in one course: part 1 has 50, part 2 has 10, with the names ARU-191 gave them', async () => {
    const rows = Array.from({ length: 6 }, (_, h) => Array.from({ length: 10 }, (_, i) => file(h + 1, { position: i + 1, photoCount: 10 }))).flat();
    const { d, links } = setup(rows);
    expect((await handlePhotoZipRequest(post(), d)).status).toBe(409);
    expect((await linkFor(d, { courseId: 'A', part: 1 })).count).toBe(50);
    const two = await linkFor(d, { courseId: 'A', part: 2 });
    expect(two.count).toBe(10);
    expect(links[1].photoPaths).toEqual(rows.slice(50).map((r) => r.photo_path));
    expect((await handlePhotoZipRequest(post({ courseId: 'A', part: 3 }), d)).status).toBe(404);
    expect(zipFileNames(rows.slice(50))[0]).toBe('Algebra - Assignment 6 - 2026-10-01 1.jpg');
  });

  it('a link made before ARU-191 / ARU-192 (homework ids only) still serves that homework\'s files', async () => {
    const rows = [file(1), file(2, { pdfBytes: 1000 }), file(3)];
    const { d, links, downloads } = setup(rows);
    links.push({ tokenHash: 'hash:old', userId: 'u-me', homeworkIds: ['h0001', 'h0003'], photoPaths: null });
    const res = await handlePhotoZipRequest(new Request(`${FN}?token=old`), d);
    expect(res.status).toBe(200);
    await res.arrayBuffer();
    expect(downloads).toEqual(['u-me/h0001/1.jpg', 'u-me/h0003/1.jpg']);
  });

  it('HEAD doesn\'t use the link up; the GET after it works once', async () => {
    const { d } = setup([file(1, { pdfBytes: 1000 })]);
    const { url } = await linkFor(d);
    expect((await handlePhotoZipRequest(new Request(url, { method: 'HEAD' }), d)).status).toBe(200);
    const get = await handlePhotoZipRequest(new Request(url), d);
    expect(get.status).toBe(200);
    await get.arrayBuffer();
    const again = await handlePhotoZipRequest(new Request(url), d);
    expect(again.status).toBe(410);
    expect(await again.text()).toBe(LINK_EXPIRED);
  });

  it('a file the user can no longer read is left out, even when the link names it', async () => {
    const rows = [file(1, { pdfBytes: 1000 }), file(2)];
    const { d, downloads } = setup(rows);
    const { url } = await linkFor(d);
    rows.splice(0, 1); // the PDF's course was hidden from them, or the homework is gone
    const res = await handlePhotoZipRequest(new Request(url), d);
    await res.arrayBuffer();
    expect(downloads).toEqual(['u-me/h0002/1.jpg']);
  });
});

describe('QA edge case: a ZIP that breaks half-way', () => {
  it('a failing download cuts the stream off, and later files are never asked for', async () => {
    const rows = [file(1), file(2, { pdfBytes: 1000 }), file(3)];
    const { d, downloads } = setup(rows, (p) => (p.endsWith('.pdf') ? new Error('storage is down') : new Uint8Array([1, 2, 3])));
    const res = await handlePhotoZipRequest(new Request((await linkFor(d)).url), d);
    expect(res.status).toBe(200); // the headers were sent with the first file
    await expect(res.arrayBuffer()).rejects.toThrow();
    expect(downloads).toEqual(['u-me/h0001/1.jpg', 'u-me/h0002/file.pdf']);
  });

  it('a reader that stops early stops the downloads', async () => {
    const asked: number[] = [];
    async function* files() {
      for (let i = 0; i < 5; i++) {
        asked.push(i);
        yield { name: `${i}.pdf`, data: new Uint8Array(10) };
      }
    }
    const reader = zipStream(files()).getReader();
    await reader.read();
    await reader.read();
    await reader.cancel();
    expect(asked).toEqual([0]);
  });
});

describe('QA AC 9: the app and the function split the same way', () => {
  // A small seeded generator, so a failure can be repeated.
  function rng(seed: number) {
    let s = seed;
    return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  }
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('mixed list %i: every Download by course entry is exactly one part of the function', (seed) => {
    const r = rng(seed);
    const rows: ZipPhoto[] = [];
    const homework = 20 + Math.floor(r() * 60);
    for (let n = 1; n <= homework; n++) {
      const course = r() < 0.5 ? 'A' : 'B';
      if (r() < 0.35) rows.push(file(n, { course, pdfBytes: Math.floor(r() * 25 * MB) + 1 }));
      else {
        const count = 1 + Math.floor(r() * 10);
        for (let i = 1; i <= count; i++) rows.push(file(n, { course, position: i, photoCount: count }));
      }
    }
    const list = asHomework(rows);
    const entries = zipEntries([...list].reverse(), (id) => (id === 'A' ? 'Algebra' : 'Biology'));
    for (const e of entries) {
      const part = pickPhotos(rows, e.courseId, e.part)!;
      expect(part).toHaveLength(e.count);
      expect(part.some((p) => p.kind === 'pdf')).toBe(e.pdf === true);
      expect(part.length).toBeLessThanOrEqual(PHOTO_ZIP_MAX);
      const pdf = part.filter((p) => p.kind === 'pdf').reduce((n, p) => n + Number(p.size), 0);
      expect(pdf).toBeLessThanOrEqual(PDF_ZIP_MAX_BYTES);
    }
    // No part beyond the app's list, and every file is in exactly one part.
    for (const course of ['A', 'B']) {
      const parts = entries.filter((e) => e.courseId === course).length;
      expect(pickPhotos(rows, course, parts + 1)).toBeNull();
      expect(entries.filter((e) => e.courseId === course).reduce((n, e) => n + e.count, 0)).toBe(rows.filter((x) => x.course_id === course).length);
    }
    expect(fitsOneZip(list)).toBe(pickPhotos(rows) !== null);
  });

  // ARU-212 (ANALYSIS: CRITERION CHANGE): the budget is 50 MB, it was 100 MB. Updated by the dev with that change.
  it('exactly 50 MB of PDFs is one part; one byte more starts a second', () => {
    const two = [1, 2].map((n) => ({ kind: 'pdf', size: 25 * MB }));
    expect(splitZipParts(two)).toHaveLength(1);
    expect(splitZipParts([two[0], { kind: 'pdf', size: 25 * MB + 1 }]).map((p) => p.length)).toEqual([1, 1]);
  });

  it('a PDF over the whole budget (can\'t happen: the bucket stops at 25 MB) still gets a part, alone', () => {
    const parts = splitZipParts([{ kind: 'photo' }, { kind: 'pdf', size: 150 * MB }, { kind: 'photo' }, { kind: 'pdf', size: 1 }]);
    expect(parts.map((p) => p.length)).toEqual([1, 1, 2]);
  });

  it('a PDF whose size is unknown counts as 0 bytes (only the 50-file limit applies)', () => {
    expect(splitZipParts(Array.from({ length: 60 }, () => ({ kind: 'pdf', size: null }))).map((p) => p.length)).toEqual([50, 10]);
  });
});
