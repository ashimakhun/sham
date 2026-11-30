/**
 * @jest-environment node
 */
// ARU-112: the photo-deletion function's logic with Supabase and Storage mocked (AC 1–3, 7, 9). ARU-170 AC 13: the
// job no longer warns (the warnings are local reminders on the phone): no claim, no send, no warning counts.
import {
  type DuePhoto,
  handlePhotoDeletionRequest,
  MAX_LEFTOVERS_PER_RUN,
  MAX_LIST_PASSES,
  MAX_PHOTOS_PER_RUN,
  MAX_SINGLE_RETRIES,
  type PhotoDeletionDeps,
  type PhotoDeletionReport,
  REMOVE_CHUNK,
} from './photo-deletion';

const SECRET = 'photo-secret-123';
const post = (headers: Record<string, string> = { 'x-cron-secret': SECRET }, method = 'POST') =>
  new Request('https://x.supabase.co/functions/v1/photo-deletion', { method, headers, body: method === 'GET' ? undefined : '{}' });

type World = {
  firstRun?: boolean;
  leftovers?: string[];
  due?: DuePhoto[];
  /** remove() throws when the call contains one of these paths. */
  failPaths?: string[];
  startFails?: boolean;
};

function deps(world: World = {}) {
  const calls: string[] = [];
  const removed: string[][] = [];
  const marked: DuePhoto[][] = [];
  const logs: string[] = [];
  const d: PhotoDeletionDeps = {
    start: jest.fn(async () => {
      calls.push('start');
      if (world.startFails) throw new Error('db down');
      return { start_date: '2026-12-08', first_run: !!world.firstRun };
    }),
    leftovers: jest.fn(async () => {
      calls.push('leftovers');
      return world.leftovers ?? [];
    }),
    due: jest.fn(async (max: number) => {
      calls.push('due');
      return (world.due ?? []).slice(0, max);
    }),
    remove: jest.fn(async (paths: string[]) => {
      calls.push(`remove:${paths.length}`);
      if (paths.some((p) => world.failPaths?.includes(p))) throw new Error('storage 500');
      removed.push(paths);
    }),
    markRemoved: jest.fn(async (photos: DuePhoto[]) => {
      calls.push('mark');
      marked.push(photos);
      return photos.length;
    }),
    log: (line) => logs.push(line),
  };
  return { d, calls, removed, marked, logs };
}

const photo = (n: number): DuePhoto => ({ homework_id: `h${n}`, photo_path: `S1/h${n}.jpg` });
const report = async (res: Response) => (await res.json()) as PhotoDeletionReport;

describe('AC 9: only the cron job', () => {
  it.each([
    ['no secret', {}],
    ['a wrong secret', { 'x-cron-secret': 'nope' }],
    ['a user JWT instead of the secret', { authorization: 'Bearer user-jwt' }],
  ])('%s is refused with 401 and nothing runs', async (_, headers) => {
    const { d, calls } = deps({ due: [photo(1)] });
    const res = await handlePhotoDeletionRequest(post(headers as Record<string, string>), SECRET, d);
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('an empty configured secret refuses everything', async () => {
    const { d, calls } = deps();
    expect((await handlePhotoDeletionRequest(post({ 'x-cron-secret': '' }), '', d)).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it('only POST', async () => {
    const { d } = deps();
    expect((await handlePhotoDeletionRequest(post({ 'x-cron-secret': SECRET }, 'GET'), SECRET, d)).status).toBe(405);
  });
});

describe('AC 1: the first run', () => {
  it('sets the start date and removes leftovers, but deletes no homework photo', async () => {
    const { d, calls } = deps({ firstRun: true, leftovers: ['x/old.jpg'], due: [photo(1)] });
    const res = await handlePhotoDeletionRequest(post(), SECRET, d);
    expect(res.status).toBe(200);
    const r = await report(res);
    expect(r).toMatchObject({ start_date_set: true, start_date: '2026-12-08', deleted: 0, leftovers_deleted: 1 });
    expect(d.due).not.toHaveBeenCalled();
    expect(d.markRemoved).not.toHaveBeenCalled();
    expect(calls).toEqual(['start', 'leftovers', 'remove:1']);
  });

  it('when the start date can\'t be read, nothing is deleted or sent (500)', async () => {
    const { d, calls } = deps({ startFails: true, due: [photo(1)] });
    const res = await handlePhotoDeletionRequest(post(), SECRET, d);
    expect(res.status).toBe(500);
    expect(calls).toEqual(['start']);
  });
});

describe('AC 2 / AC 3: deleting due photos', () => {
  it('deletes the files first, then marks the rows; counts are reported', async () => {
    const { d, calls, removed, marked } = deps({ due: [photo(1), photo(2)] });
    const r = await report(await handlePhotoDeletionRequest(post(), SECRET, d));
    expect(calls).toEqual(['start', 'leftovers', 'due', 'remove:2', 'mark']);
    expect(removed).toEqual([['S1/h1.jpg', 'S1/h2.jpg']]);
    expect(marked).toEqual([[photo(1), photo(2)]]);
    expect(r).toMatchObject({ start_date_set: false, deleted: 2, failed: 0 });
  });

  it('a failed Storage call keeps those rows (retried next run) and the other chunks still go', async () => {
    const due = Array.from({ length: REMOVE_CHUNK + 1 }, (_, i) => photo(i));
    const { d, marked, logs } = deps({ due, failPaths: [due[REMOVE_CHUNK].photo_path] });
    const r = await report(await handlePhotoDeletionRequest(post(), SECRET, d));
    expect(r).toMatchObject({ deleted: REMOVE_CHUNK, failed: 1 });
    expect(marked.flat().map((p) => p.homework_id)).not.toContain(`h${REMOVE_CHUNK}`);
    expect(logs.join('\n')).toMatch(/photo delete failed for 1 photo/);
  });

  it('a failed mark counts as failed', async () => {
    const { d } = deps({ due: [photo(1)] });
    (d.markRemoved as jest.Mock).mockRejectedValueOnce(new Error('db hiccup'));
    const r = await report(await handlePhotoDeletionRequest(post(), SECRET, d));
    expect(r).toMatchObject({ deleted: 0, failed: 1 });
  });

  it('an empty day does nothing and reports zeros', async () => {
    const { d } = deps();
    const r = await report(await handlePhotoDeletionRequest(post(), SECRET, d));
    expect(r).toEqual({
      start_date_set: false,
      start_date: '2026-12-08',
      deleted: 0,
      failed: 0,
      leftovers_deleted: 0,
      leftovers_failed: 0,
    });
    expect(d.remove).not.toHaveBeenCalled();
  });

  it('edge case: one run asks for at most MAX_PHOTOS_PER_RUN, in chunks of REMOVE_CHUNK', async () => {
    const due = Array.from({ length: MAX_PHOTOS_PER_RUN + 5 }, (_, i) => photo(i));
    const { d } = deps({ due });
    const r = await report(await handlePhotoDeletionRequest(post(), SECRET, d));
    expect(d.due).toHaveBeenCalledWith(MAX_PHOTOS_PER_RUN);
    expect(r.deleted).toBe(MAX_PHOTOS_PER_RUN);
    expect((d.remove as jest.Mock).mock.calls.every(([paths]) => paths.length <= REMOVE_CHUNK)).toBe(true);
  });
});

describe('AC 7: leftovers', () => {
  // ARU-220: was "leftovers_deleted: 0, leftovers_failed: 2". A failed call is now tried again one name at a time, so
  // the file Storage can remove (b.jpg) is no longer held up by the one it can't (a.jpg).
  it('are deleted on every run; a failed file is counted, the others of its call are still removed and the run goes on', async () => {
    const { d, removed } = deps({ leftovers: ['a.jpg', 'b.jpg'], failPaths: ['a.jpg'], due: [photo(1)] });
    const r = await report(await handlePhotoDeletionRequest(post(), SECRET, d));
    expect(r).toMatchObject({ leftovers_deleted: 1, leftovers_failed: 1, deleted: 1 });
    expect(removed).toEqual([['b.jpg'], ['S1/h1.jpg']]);
  });
});

describe('ARU-170 AC 13: no warnings from the job', () => {
  it('the deps have no warning step and the report no warning counts', async () => {
    const { d, calls, logs } = deps({ due: [photo(1)] });
    expect(Object.keys(d).sort()).toEqual(['due', 'leftovers', 'log', 'markRemoved', 'remove', 'start']);
    const r = await report(await handlePhotoDeletionRequest(post(), SECRET, d));
    expect(Object.keys(r).some((k) => k.startsWith('warning'))).toBe(false);
    expect(calls).toEqual(['start', 'leftovers', 'due', 'remove:1', 'mark']);
    expect(logs.join('\n')).not.toMatch(/warning/i);
  });

  it('the function source no longer claims warnings or sends anything', () => {
    const fs = jest.requireActual<{ readFileSync: (f: string, e: 'utf8') => string }>('fs');
    for (const file of ['supabase/functions/_shared/photo-deletion.ts', 'supabase/functions/photo-deletion/index.ts']) {
      const source = fs.readFileSync(file, 'utf8');
      expect(source).not.toMatch(/rpc<[^>]*>\('claim_photo_deletion_warnings'|sendPushMessages|sendTelegramMessages/);
    }
  });
});

// ARU-220: the job hands every listed name to Storage (no path check before remove()), and names it can't remove
// never use up the list. The Storage and the two lists are modelled: a list returns the oldest `max` names still
// there, remove() deletes them, and throws for a call that holds a name Storage won't remove.
describe('ARU-220: the lists make progress', () => {
  /** Names the ARU-216 path check refuses; every one of them is a real, removable object here. */
  const refusedShape = (i: number) =>
    [`u/h${i}/../x${i}.jpg`, `u/h${i}/a%2eb.jpg`, `u/h${i}/a%2Fb.jpg`, `u\\h${i}\\1.jpg`, `/u/h${i}/1.jpg`, `u/h${i}//1.jpg`, `u/h${i}/a\nb.jpg`][i % 7];

  function storage(names: string[], stuck: (name: string) => boolean = () => false) {
    let left = [...names];
    let removeCalls = 0;
    const listCalls: number[] = [];
    const logs: string[] = [];
    const marked: DuePhoto[] = [];
    const remove = async (paths: string[]) => {
      removeCalls++;
      if (paths.length > REMOVE_CHUNK) throw new Error('too many');
      if (paths.some(stuck)) throw new Error('storage 400: Invalid key');
      const gone = new Set(paths);
      left = left.filter((n) => !gone.has(n));
    };
    const asLeftovers: PhotoDeletionDeps = {
      start: async () => ({ start_date: '2026-12-08', first_run: false }),
      leftovers: async (max) => {
        listCalls.push(max);
        return left.slice(0, max);
      },
      due: async () => [],
      remove,
      markRemoved: async () => 0,
      log: (line) => logs.push(line),
    };
    const asDue: PhotoDeletionDeps = {
      ...asLeftovers,
      leftovers: async () => [],
      due: async (max) => {
        listCalls.push(max);
        const done = new Set(marked.map((p) => p.photo_path));
        // A due row stays listed until it is marked, whether or not its file is still there.
        return names.filter((n) => !done.has(n)).slice(0, max).map((n) => ({ homework_id: `hw:${n}`, photo_path: n }));
      },
      markRemoved: async (photos) => {
        marked.push(...photos);
        return photos.length;
      },
    };
    return { asLeftovers, asDue, left: () => left, removeCalls: () => removeCalls, listCalls, logs, marked };
  }
  const run = async (d: PhotoDeletionDeps) => report(await handlePhotoDeletionRequest(post(), SECRET, d));
  const good = (n: number) => Array.from({ length: n }, (_, i) => `u/good/${i}.jpg`);

  it('more refused-shape leftovers than one run handles: all of them and the files after them are gone in 3 runs', async () => {
    const bad = Array.from({ length: 2 * MAX_LEFTOVERS_PER_RUN + 500 }, (_, i) => refusedShape(i));
    const s = storage([...bad, ...good(30)]);
    const first = await run(s.asLeftovers);
    expect(first).toMatchObject({ leftovers_deleted: MAX_LEFTOVERS_PER_RUN, leftovers_failed: 0 });
    expect(s.left()).toHaveLength(bad.length + 30 - MAX_LEFTOVERS_PER_RUN);
    await run(s.asLeftovers);
    const third = await run(s.asLeftovers);
    expect(third).toMatchObject({ leftovers_deleted: 530, leftovers_failed: 0 });
    expect(s.left()).toEqual([]);
    // One list call per run: the list is only asked for again after a failure.
    expect(s.listCalls).toEqual([MAX_LEFTOVERS_PER_RUN, MAX_LEFTOVERS_PER_RUN, MAX_LEFTOVERS_PER_RUN]);
    expect(s.logs.join('\n')).not.toMatch(/refused|failed for/);
  });

  it('the issue\'s case: 1000 names Storage will not remove, then good ones: the good ones are removed in the same run', async () => {
    const bad = Array.from({ length: MAX_LEFTOVERS_PER_RUN }, (_, i) => refusedShape(i));
    const s = storage([...bad, ...good(250)], (n) => !n.startsWith('u/good/'));
    const r = await run(s.asLeftovers);
    expect(r).toMatchObject({ leftovers_deleted: 250, leftovers_failed: MAX_LEFTOVERS_PER_RUN });
    expect(s.left()).toEqual(bad);
    expect(s.listCalls).toEqual([MAX_LEFTOVERS_PER_RUN, 2 * MAX_LEFTOVERS_PER_RUN]);
    // Bounded work: 10 calls of 100, 200 single retries, then 3 calls for the 250 good files.
    expect(s.removeCalls()).toBe(10 + MAX_SINGLE_RETRIES + 3);
    // The next run is the same: the stuck names are counted again and hold nothing up.
    const good2 = Array.from({ length: 40 }, (_, i) => `u/good/later-${i}.jpg`);
    const s2 = storage([...bad, ...good2], (n) => !n.startsWith('u/good/'));
    expect(await run(s2.asLeftovers)).toMatchObject({ leftovers_deleted: 40, leftovers_failed: MAX_LEFTOVERS_PER_RUN });
    // No stored name in a log line.
    for (const name of bad.slice(0, 20)) expect(s.logs.join('\n')).not.toContain(name);
  });

  it('several thousand stuck names in front: the good files behind them are still reached in one run', async () => {
    const stuckCount = (MAX_LIST_PASSES - 1) * MAX_LEFTOVERS_PER_RUN;
    const bad = Array.from({ length: stuckCount }, (_, i) => `u/stuck/${i}.jpg`);
    const s = storage([...bad, ...good(120)], (n) => n.startsWith('u/stuck/'));
    const r = await run(s.asLeftovers);
    expect(r).toMatchObject({ leftovers_deleted: 120, leftovers_failed: stuckCount });
    expect(s.left()).toEqual(bad);
    expect(s.listCalls).toHaveLength(MAX_LIST_PASSES);
  });

  it('one stuck name in a call of 100 holds up only itself', async () => {
    const names = good(REMOVE_CHUNK);
    names[37] = 'u/h/a%2eb.jpg';
    const s = storage(names, (n) => n === 'u/h/a%2eb.jpg');
    const r = await run(s.asLeftovers);
    expect(r).toMatchObject({ leftovers_deleted: REMOVE_CHUNK - 1, leftovers_failed: 1 });
    expect(s.left()).toEqual(['u/h/a%2eb.jpg']);
    expect(s.removeCalls()).toBe(1 + REMOVE_CHUNK);
    expect(s.listCalls).toEqual([MAX_LEFTOVERS_PER_RUN]);
  });

  it('Storage down: every file is counted as failed once and the run stays bounded', async () => {
    const all = good(3 * MAX_LEFTOVERS_PER_RUN);
    const s = storage(all, () => true);
    const r = await run(s.asLeftovers);
    // Asked for again, longer, while the list comes back full; the fourth list holds nothing new, so the run ends.
    expect(s.listCalls).toEqual([1000, 2000, 3000, 4000]);
    expect(s.listCalls.length).toBeLessThanOrEqual(MAX_LIST_PASSES);
    expect(r.leftovers_deleted).toBe(0);
    expect(r.leftovers_failed).toBe(all.length);
    expect(s.removeCalls()).toBe(all.length / REMOVE_CHUNK + MAX_SINGLE_RETRIES);
    expect(s.left()).toEqual(all);
  });

  it('due photos: 1000 that can\'t be removed do not stop the due photos after them, and only removed ones are marked', async () => {
    const bad = Array.from({ length: MAX_PHOTOS_PER_RUN }, (_, i) => refusedShape(i));
    const ok = good(60);
    const s = storage([...bad, ...ok], (n) => !n.startsWith('u/good/'));
    const r = await run(s.asDue);
    expect(r).toMatchObject({ deleted: 60, failed: MAX_PHOTOS_PER_RUN });
    expect(s.marked.map((p) => p.photo_path)).toEqual(ok);
    expect(s.listCalls).toEqual([MAX_PHOTOS_PER_RUN, 2 * MAX_PHOTOS_PER_RUN]);
  });

  it('due photos with refused-shape names are removed and marked; more than one run\'s worth is finished in the next runs', async () => {
    const bad = Array.from({ length: MAX_PHOTOS_PER_RUN + 300 }, (_, i) => refusedShape(i));
    const s = storage(bad);
    expect(await run(s.asDue)).toMatchObject({ deleted: MAX_PHOTOS_PER_RUN, failed: 0 });
    expect(await run(s.asDue)).toMatchObject({ deleted: 300, failed: 0 });
    expect(s.left()).toEqual([]);
    expect(s.marked).toHaveLength(bad.length);
  });
});
