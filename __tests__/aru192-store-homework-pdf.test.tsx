// ARU-192 AC 2, 5, 6: sending homework with one PDF, with the real StoreProvider against a fake Supabase client (as
// aru191-store-homework-photos.test.tsx): the PDF goes to <uid>/<id>/file.pdf in homework-files as application/pdf, then
// one submit_homework() call saves it; a failed save removes the file; loading signs PDF links from homework-files.
import { act, render } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';

import { homeworkPdfName, StoreProvider, useStore } from '@/lib/store';

type Op = { op: string; args: unknown[] };

const mockLog: string[] = [];
const mockState = {
  savedRows: [] as string[], // homework ids that exist (an earlier attempt that saved)
  insertError: null as null | { code?: string; message: string },
  uploadError: null as null | { message: string; statusCode?: string },
  /** The upload (1-based) that fails with uploadError; 0 = every one. */
  failUpload: 0,
  removeError: null as null | { message: string },
  removed: [] as string[][],
  uploads: [] as string[],
  inserted: null as null | Record<string, unknown>,
  /** Bucket of each upload / remove call, in order. */
  buckets: [] as string[],
  uploadOptions: [] as unknown[],
  pdfRows: [] as Record<string, unknown>[],
  rpcs: [] as string[],
};

jest.mock('@/lib/supabase', () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    const ops: Op[] = [];
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'eq', 'insert', 'delete', 'update', 'limit', 'lt', 'or', 'in']) {
      q[m] = (...args: unknown[]) => {
        ops.push({ op: m, args });
        return q;
      };
    }
    q.then = (resolve: (v: unknown) => unknown) => {
      const has = (o: string) => ops.some((x) => x.op === o);
      if (table === 'homework_pdfs') return resolve({ data: mockState.pdfRows, error: null });
      if (table === 'homework' && !has('eq') && !has('insert')) {
        return resolve({
          data: mockState.pdfRows.length
            ? [{ id: 'hp', student_id: 'S1', course_id: 'A', title: 'PDF hw', description: '', photo_path: null, status: 'submitted', checked_by: null, checked_at: null, mentor_comment: null, created_at: '2026-11-20T10:00:00Z' }]
            : [],
          error: null,
        });
      }
      if (table === 'profiles') return resolve({ data: [{ id: 'S1', full_name: 'Student Sam', role: 'student' }], error: null });
      if (table === 'course_members') {
        return resolve({ data: [{ course_id: 'A', user_id: 'S1', added_by: 'M', added_at: '2026-11-01T10:00:00Z' }], error: null });
      }
      if (table === 'homework' && has('insert')) {
        mockLog.push('homework.insert');
        mockState.inserted = ops.find((x) => x.op === 'insert')!.args[0] as Record<string, unknown>;
        if (!mockState.insertError) mockState.savedRows.push(String(mockState.inserted.id));
        return resolve({ data: null, error: mockState.insertError });
      }
      if (table === 'homework' && has('eq')) {
        const byId = ops.find((x) => x.op === 'eq' && x.args[0] === 'id');
        const ids = byId ? mockState.savedRows.filter((id) => id === byId.args[1]) : mockState.savedRows;
        return resolve({ data: ids.map((id) => ({ id })), error: null });
      }
      return resolve({ data: [], error: null });
    };
    return q;
  };
  const channel = () => {
    const c: Record<string, unknown> = {};
    c.on = () => c;
    c.subscribe = () => c;
    return c;
  };
  const bucketFor = (name: string) => ({
    upload: (path: string, _file: unknown, options: unknown) => {
      mockState.buckets.push(name);
      mockState.uploadOptions.push(options);
      mockLog.push('upload');
      mockState.uploads.push(path);
      const fails = !!mockState.uploadError && (!mockState.failUpload || mockState.uploads.length === mockState.failUpload);
      return Promise.resolve({ data: fails ? null : { path }, error: fails ? mockState.uploadError : null });
    },
    remove: (paths: string[]) => {
      mockState.buckets.push(name);
      mockLog.push('remove');
      mockState.removed.push(paths);
      return Promise.resolve({ data: [], error: mockState.removeError });
    },
    createSignedUrl: () => ok({ signedUrl: 'https://signed.example/x' }),
    createSignedUrls: (paths: string[]) => ok(paths.map((p) => ({ path: p, signedUrl: `https://signed.example/${name}/${p}` }))),
  });
  return {
    supabase: {
      auth: {
        getSession: () => ok({ session: { user: { id: 'S1' } } }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
      },
      from: (table: string) => query(table),
      // ARU-191: the homework and its photos are saved by submit_homework() (0081).
      rpc: (name: string, args: Record<string, unknown>) => {
        mockState.rpcs.push(name);
        if (name !== 'submit_homework') return ok([]);
        mockLog.push('homework.insert');
        mockState.inserted = args;
        if (!mockState.insertError) mockState.savedRows.push(String(args.homework_id));
        return Promise.resolve({ data: null, error: mockState.insertError });
      },
      channel,
      removeChannel: () => {},
      storage: { from: (name: string) => bucketFor(name) },
    },
  };
});

let store: ReturnType<typeof useStore>;
function Probe() {
  store = useStore();
  return <Text>{store.currentUser?.role ?? 'none'}</Text>;
}
const flush = () => act(async () => {});

async function mount() {
  await render(
    <StoreProvider>
      <Probe />
    </StoreProvider>,
  );
  await flush();
  await flush();
  expect(store.currentUser?.role).toBe('student');
  mockLog.length = 0;
}

const pdf = (over: Record<string, unknown> = {}) => ({ uri: 'file:///Essay.pdf', name: 'Essay.pdf', size: 1_200_000, mimeType: 'application/pdf', ...over });
const send = (file = pdf()) =>
  store.addHomework({ id: 'h1', courseId: 'A', assignmentId: 'as1', title: 'Essay', description: ' Mine ', pdf: file });

beforeEach(() => {
  jest.spyOn(AppState, 'addEventListener').mockImplementation(
    () => ({ remove: () => {} }) as ReturnType<typeof AppState.addEventListener>,
  );
  Object.assign(mockState, {
    savedRows: [],
    insertError: null,
    uploadError: null,
    failUpload: 0,
    removeError: null,
    removed: [],
    uploads: [],
    inserted: null,
    buckets: [],
    uploadOptions: [],
    pdfRows: [],
    rpcs: [],
  });
  mockLog.length = 0;
  globalThis.fetch = jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(1_200_000) })) as unknown as typeof fetch;
});
afterEach(() => jest.restoreAllMocks());

describe('ARU-192: sending homework with a PDF', () => {
  it('AC 5: removes a leftover, uploads to homework-files as a PDF, then saves it in one submit_homework call', async () => {
    await mount();
    await act(() => send());
    expect(mockState.removed[0]).toEqual(['S1/h1/file.pdf']);
    expect(mockState.uploads).toEqual(['S1/h1/file.pdf']);
    expect(mockState.buckets.slice(0, 2)).toEqual(['homework-files', 'homework-files']);
    expect(mockState.uploadOptions[0]).toEqual({ contentType: 'application/pdf' });
    expect(mockState.inserted).toEqual({
      homework_id: 'h1',
      course_id: 'A',
      assignment_id: 'as1',
      title: 'Essay',
      description: 'Mine',
      photo_paths: [],
      pdf_path: 'S1/h1/file.pdf',
      pdf_name: 'Essay.pdf',
    });
  });

  it('edge case: no type from the picker but a .pdf name is accepted, and always uploaded as application/pdf', async () => {
    await mount();
    await act(() => send(pdf({ mimeType: undefined })));
    expect(mockState.uploadOptions[0]).toEqual({ contentType: 'application/pdf' });
  });

  it('AC 2: a file that is not a PDF, or over 25 MB, is refused before uploading', async () => {
    await mount();
    await expect(send(pdf({ name: 'a.docx', mimeType: 'application/msword' }))).rejects.toThrow('The file must be a PDF up to 25 MB.');
    await expect(send(pdf({ size: 26 * 1024 * 1024 }))).rejects.toThrow('The file must be a PDF up to 25 MB.');
    // Unknown size: what was actually read decides.
    globalThis.fetch = jest.fn(async () => ({ arrayBuffer: async () => new ArrayBuffer(26 * 1024 * 1024) })) as unknown as typeof fetch;
    await expect(send(pdf({ size: undefined }))).rejects.toThrow('The file must be a PDF up to 25 MB.');
    expect(mockState.uploads).toEqual([]);
  });

  it('AC 2: the bucket refusing the file shows the PDF rule', async () => {
    await mount();
    mockState.uploadError = { message: 'The object exceeded the maximum allowed size', statusCode: '413' };
    await expect(send()).rejects.toThrow('The file must be a PDF up to 25 MB.');
    expect(mockLog).not.toContain('homework.insert');
  });

  it('AC 5: a failed save removes the uploaded PDF and saves nothing', async () => {
    await mount();
    mockState.insertError = { code: '23514', message: "The PDF wasn't uploaded. Try again." };
    await expect(send()).rejects.toThrow("The PDF wasn't uploaded. Try again.");
    expect(mockState.removed.at(-1)).toEqual(['S1/h1/file.pdf']);
    expect(mockState.buckets.at(-1)).toBe('homework-files');
  });

  it('AC 5: a failed leftover removal stops the send', async () => {
    await mount();
    mockState.removeError = { message: 'Network request failed' };
    await expect(send()).rejects.toThrow('Network request failed');
    expect(mockState.uploads).toEqual([]);
  });

  it('a retry of a send that already saved is done', async () => {
    await mount();
    mockState.savedRows = ['h1'];
    await act(() => send());
    expect(mockState.uploads).toEqual([]);
  });
});

describe('ARU-192: loading', () => {
  it('AC 6: a homework gets its PDF with name, size and a signed link from homework-files', async () => {
    mockState.pdfRows = [{ homework_id: 'hp', path: 'S1/hp/file.pdf', name: 'Essay.pdf', size: 1234 }];
    await mount();
    const h = store.visibleHomework.find((x) => x.id === 'hp');
    expect(h?.pdf).toEqual({
      path: 'S1/hp/file.pdf',
      name: 'Essay.pdf',
      size: 1234,
      url: 'https://signed.example/homework-files/S1/hp/file.pdf',
    });
  });
});

describe('ARU-192 edge case: a very long file name', () => {
  it('is cut to 200 characters, keeping .pdf', () => {
    const name = homeworkPdfName(`${'x'.repeat(250)}.pdf`);
    expect([...name]).toHaveLength(200);
    expect(name.endsWith('.pdf')).toBe(true);
    expect(homeworkPdfName('Essay.pdf')).toBe('Essay.pdf');
    expect(homeworkPdfName('')).toBe('file.pdf');
    expect([...homeworkPdfName('😀'.repeat(300))]).toHaveLength(200);
  });
});
