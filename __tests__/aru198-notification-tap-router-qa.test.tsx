// ARU-198 QA: the tap handler on a real expo-router tree (the app's real route names; screens stubbed, the real
// start screen and the real handler). The dev tests mock the router; here the navigation state is real, so back,
// the tab underneath, the Homework-tab switch and the discard prompt are checked as the router does them (AC 2 to AC 4,
// AC 8). A tap is simulated by handing the handler a notification response: a real tap needs an iPhone.
import { act, screen } from '@testing-library/react-native';
import { Text } from 'react-native';

import { __resetNotificationTaps, NotificationTaps } from '@/components/NotificationTaps';
import type { useStore } from '@/lib/store';

import { courseA, fakeStore, hw, users } from './helpers/fakeStore';
import { setStore } from './helpers/mocks';

type Store = ReturnType<typeof useStore>;

jest.mock('@/lib/store', () => require('./helpers/mocks').store);
jest.mock('react-native-safe-area-context', () => require('react-native-safe-area-context/jest/mock').default);

type Entry = { name: string; isDirectory: () => boolean };
const fs = jest.requireActual<{ readdirSync: (dir: string, options: { withFileTypes: true }) => Entry[] }>('fs');
const walk = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e: Entry) =>
    e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]);

const N = require('expo-notifications') as {
  __setLastResponse: (r: unknown) => void;
  __tap: (r: unknown) => void;
  __reset: () => void;
  DEFAULT_ACTION_IDENTIFIER: string;
};

const COURSE = '33333333-3333-4333-8333-333333333333';
const MEETING = '44444444-4444-4444-8444-444444444444';
const ASSIGNMENT = '55555555-5555-4555-8555-555555555555';
const HOMEWORK = '66666666-6666-4666-8666-666666666666';
const POST = '77777777-7777-4777-8777-777777777777';
const FILE = '88888888-8888-4888-8888-888888888888';
const GONE = '99999999-9999-4999-8999-999999999999';

let n = 0;
const response = (data: unknown) => ({
  actionIdentifier: N.DEFAULT_ACTION_IDENTIFIER,
  notification: { date: 1_800_000_000_000 + ++n, request: { identifier: `qa-${n}`, content: { title: 'Sham', body: 'x', data } } },
});

const approved = { ...users.S1, accessStatus: 'approved' as const };
const signedIn = (over: Partial<Store> = {}) =>
  fakeStore('S1', {
    session: {} as never,
    currentUser: approved,
    courses: [{ ...courseA, id: COURSE }],
    meetings: [{ id: MEETING } as never],
    assignments: [{ id: ASSIGNMENT } as never],
    visibleHomework: [hw({ id: HOMEWORK, studentId: 'S2' })],
    materials: [{ id: POST } as never],
    materialFiles: [{ id: FILE } as never],
    ...over,
  });

// Every path the router was on, in order (AC 2: the Homework tab must never show before the target).
const visited: string[] = [];
// The Notes stub's unsaved text and what its discard prompt was asked (AC 3, row 12).
const notes: { dirty: boolean; repeat: (() => void) | null; asked: number } = { dirty: false, repeat: null, asked: 0 };

function tree() {
  const { Stack, Tabs, usePathname, usePreventRemove } = require('expo-router');
  const routes: Record<string, unknown> = {};
  for (const f of walk('src/app')) {
    const route = f.replace(/^src\/app\//, '').replace(/\.tsx?$/, '');
    routes[route] = () => <Text>{`route:${route}`}</Text>;
  }
  function Trail() {
    const pathname = usePathname();
    if (visited[visited.length - 1] !== pathname) visited.push(pathname);
    return null;
  }
  // As src/app/_layout.tsx: the handler next to the Stack; the modals are modals.
  routes['_layout'] = () => (
    <>
      <Trail />
      <NotificationTaps />
      <Stack>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="homework/new" options={{ presentation: 'modal' }} />
        <Stack.Screen name="courses/new" options={{ presentation: 'modal' }} />
      </Stack>
    </>
  );
  routes['(tabs)/_layout'] = () => (
    <Tabs>
      <Tabs.Screen name="homework" />
      <Tabs.Screen name="courses" />
      <Tabs.Screen name="materials" />
      <Tabs.Screen name="profile" />
    </Tabs>
  );
  // The real start screen (sign-in / loading / redirect to the Homework tab).
  routes['index'] = require('@/app/index').default;
  // Notes with unsaved text: the same guard as the real screen (usePreventRemove, then repeat on Discard).
  routes['courses/[id]/meetings/[meetingId]/notes'] = function NotesStub() {
    usePreventRemove(notes.dirty, ({ repeat }: { repeat: () => void }) => {
      notes.asked += 1;
      notes.repeat = repeat;
    });
    return <Text>route:notes</Text>;
  };
  return routes;
}

async function start(initialUrl: string) {
  const { renderRouter } = require('expo-router/testing-library');
  await renderRouter(tree(), { initialUrl });
  await settle();
}
const settle = async () => {
  await act(async () => {
    // renderRouter runs on Jest's fake timers.
    for (let i = 0; i < 8; i++) await jest.advanceTimersByTimeAsync(20);
  });
};
const tap = async (data: unknown) => {
  await act(async () => N.__tap(response(data)));
  await settle();
};
const back = async () => {
  const { router } = require('expo-router');
  await act(async () => router.back());
  await settle();
};
const go = async (href: string) => {
  const { router } = require('expo-router');
  await act(async () => router.push(href));
  await settle();
};
/** The screens of the root stack, bottom first: ['(tabs)'] = only the tabs, nothing to go back to. */
const rootStack = (): string[] =>
  (screen as unknown as { getRouterState: () => { routes: { state?: { routes: { name: string }[] } }[] } })
    .getRouterState()
    .routes[0].state!.routes.map((r) => r.name);
const path = () => (screen as unknown as { getPathnameWithParams: () => string }).getPathnameWithParams();

beforeEach(() => {
  jest.useFakeTimers();
  __resetNotificationTaps();
  N.__reset();
  visited.length = 0;
  notes.dirty = false;
  notes.repeat = null;
  notes.asked = 0;
});

// [row, data, the screen that opens, the tab back lands on]
const ROWS: [string, Record<string, string>, string, string][] = [
  ['1 course chat', { kind: 'chat_message', course_id: COURSE }, `/courses/${COURSE}/chat`, '/courses'],
  ['2 general chat', { kind: 'general_chat' }, '/general-chat', '/profile'],
  ['3 new homework', { kind: 'new_homework', assignment_id: ASSIGNMENT }, `/homework/new?assignmentId=${ASSIGNMENT}`, '/homework'],
  ['4 homework due soon', { sham: 'reminder', kind: 'homework_due', assignment_id: ASSIGNMENT }, `/homework/new?assignmentId=${ASSIGNMENT}`, '/homework'],
  ['ARU-193 homework reminder', { kind: 'homework_reminder', assignment_id: ASSIGNMENT }, `/homework/new?assignmentId=${ASSIGNMENT}`, '/homework'],
  ['5 homework reviewed', { kind: 'homework_reviewed', homework_id: HOMEWORK }, `/homework/${HOMEWORK}`, '/homework'],
  ['6 homework submitted', { kind: 'homework_submitted', homework_id: HOMEWORK }, `/homework/${HOMEWORK}`, '/homework'],
  ['7 blog post', { kind: 'new_material', material_id: POST }, `/materials/${POST}`, '/materials'],
  ['8 knowledge base file', { kind: 'new_material', file_id: FILE }, `/materials/files/${FILE}`, '/materials'],
  ['9 meeting notes', { kind: 'meeting_notes', course_id: COURSE, meeting_id: MEETING }, `/courses/${COURSE}/meetings/${MEETING}/notes`, '/courses'],
  ['10 meeting started', { sham: 'reminder', kind: 'meeting_started', course_id: COURSE, meeting_id: MEETING }, `/courses/${COURSE}`, '/courses'],
  ['11 new account', { kind: 'new_account' }, '/roles', '/profile'],
];

describe('closed app: the tap that started Sham (AC 2, AC 3, AC 4)', () => {
  it.each(ROWS)('row %s: its screen opens, the Homework tab never shows first, back lands on its tab', async (_row, data, href, tab) => {
    setStore(signedIn());
    N.__setLastResponse(response({ ...data, to: 'S1' }));
    await start('/');
    expect(path()).toBe(href);
    // AC 2: start screen, then the target. The only stop in between is the target's own tab, put underneath.
    expect(visited.filter((p) => p !== '/' && p !== tab && p !== href.split('?')[0])).toEqual([]);
    // AC 3: back lands on the target's tab, and there is nothing under that.
    expect(rootStack()).toEqual(['(tabs)', href.split('?')[0].replace(COURSE, '[id]').replace(MEETING, '[meetingId]').replace(/(homework|materials|files)\/[0-9a-f-]{36}/g, '$1/[id]').slice(1)]);
    await back();
    expect(path()).toBe(tab);
    expect(rootStack()).toEqual(['(tabs)']);
  });

  // ARU-222: fails until the bug is fixed (the start screen is left under the tabs).
  it('ARU-222 row 12: the Homework tab opens, with nothing to go back to (the start screen is not left underneath)', async () => {
    setStore(signedIn());
    N.__setLastResponse(response({ sham: 'reminder', kind: 'photo_deletion', to: 'S1' }));
    await start('/');
    expect(path()).toBe('/homework');
    // A start without a tap leaves only the tabs (see "no tap" below).
    expect(rootStack()).toEqual(['(tabs)']);
  });

  it('rows 3 / 4 after I sent the homework: my homework\'s details, back to the Homework tab', async () => {
    setStore(signedIn({ visibleHomework: [hw({ id: HOMEWORK, studentId: 'S1', assignmentId: ASSIGNMENT })] }));
    N.__setLastResponse(response({ kind: 'new_homework', to: 'S1', assignment_id: ASSIGNMENT }));
    await start('/');
    expect(path()).toBe(`/homework/${HOMEWORK}`);
    await back();
    expect(path()).toBe('/homework');
  });

  it('AC 8: an item that is gone still opens its screen once (after the one reload), back works', async () => {
    const store = signedIn();
    setStore(store);
    N.__setLastResponse(response({ kind: 'chat_message', to: 'S1', course_id: GONE }));
    await start('/');
    expect(store.reloadOnce).toHaveBeenCalledTimes(1);
    expect(path()).toBe(`/courses/${GONE}/chat`);
    expect(visited).not.toContain('/homework');
    await back();
    expect(path()).toBe('/courses');
  });

  it('no tap: Sham starts on the Homework tab as before', async () => {
    setStore(signedIn());
    await start('/');
    expect(path()).toBe('/homework');
    expect(rootStack()).toEqual(['(tabs)']);
  });

  it.each([
    ['an old push with no data', undefined],
    ['an unknown kind', { kind: 'brand_new', to: 'S1' }],
    ['a broken id', { kind: 'chat_message', to: 'S1', course_id: '../../roles' }],
    ['another account\'s notification (AC 6)', { kind: 'chat_message', to: 'S2', course_id: COURSE }],
  ])('%s: Sham just starts on the Homework tab', async (_name, data) => {
    setStore(signedIn());
    N.__setLastResponse(response(data));
    await start('/');
    expect(path()).toBe('/homework');
    expect(visited.filter((p) => p !== '/' && p !== '/homework')).toEqual([]);
  });

  it('AC 5: signed out: the sign-in screen stays; nothing opens', async () => {
    setStore(fakeStore(null, { session: null }));
    N.__setLastResponse(response({ kind: 'chat_message', to: 'S1', course_id: COURSE }));
    await start('/');
    expect(path()).toBe('/');
    expect(visited).toEqual(['/']);
  });
});

describe('Sham already open (AC 3, AC 4)', () => {
  it.each(ROWS)('row %s: opens on top of where I am, back returns there', async (_row, data, href) => {
    setStore(signedIn());
    await start('/materials');
    await go('/notifications');
    await tap({ ...data, to: 'S1' });
    expect(path()).toBe(href);
    await back();
    expect(path()).toBe('/notifications');
  });

  it('AC 4: already on that exact screen: no second copy (one back leaves it)', async () => {
    setStore(signedIn());
    await start('/courses');
    await go(`/courses/${COURSE}/chat`);
    await tap({ kind: 'chat_message', to: 'S1', course_id: COURSE });
    expect(path()).toBe(`/courses/${COURSE}/chat`);
    await back();
    expect(path()).toBe('/courses');
  });

  it('AC 4: Send homework for the same assignment is not opened twice; another assignment is', async () => {
    const other = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    setStore(signedIn({ assignments: [{ id: ASSIGNMENT } as never, { id: other } as never] }));
    await start('/homework');
    await go(`/homework/new?assignmentId=${ASSIGNMENT}`);
    await tap({ kind: 'new_homework', to: 'S1', assignment_id: ASSIGNMENT });
    await back();
    expect(path()).toBe('/homework');
    await go(`/homework/new?assignmentId=${ASSIGNMENT}`);
    await tap({ kind: 'new_homework', to: 'S1', assignment_id: other });
    expect(path()).toBe(`/homework/new?assignmentId=${other}`);
    await back();
    expect(path()).toBe(`/homework/new?assignmentId=${ASSIGNMENT}`);
  });

  it('a modal is open (New course): the target opens on top, back returns to the modal', async () => {
    setStore(signedIn());
    await start('/courses');
    await go('/courses/new');
    await tap({ kind: 'homework_reviewed', to: 'S1', homework_id: HOMEWORK });
    expect(path()).toBe(`/homework/${HOMEWORK}`);
    await back();
    expect(path()).toBe('/courses/new');
  });

  it('two taps in a row: each opens its own screen, in order', async () => {
    setStore(signedIn());
    await start('/courses');
    await tap({ kind: 'chat_message', to: 'S1', course_id: COURSE });
    await tap({ kind: 'new_material', to: 'S1', material_id: POST });
    expect(path()).toBe(`/materials/${POST}`);
    await back();
    expect(path()).toBe(`/courses/${COURSE}/chat`);
    await back();
    expect(path()).toBe('/courses');
  });

  // ARU-222: fails until the bug is fixed (a second copy of the tabs is pushed on top instead).
  it('ARU-222 row 12 from a screen above the tabs: the Homework tab shows and the screens above are closed', async () => {
    setStore(signedIn());
    await start('/courses');
    await go(`/courses/${COURSE}`);
    await go(`/courses/${COURSE}/chat`);
    await tap({ sham: 'reminder', kind: 'photo_deletion', to: 'S1' });
    expect(path()).toBe('/homework');
    expect(rootStack()).toEqual(['(tabs)']);
  });

  it('row 12 from another tab: switches to the Homework tab', async () => {
    setStore(signedIn());
    await start('/profile');
    await tap({ sham: 'reminder', kind: 'photo_deletion', to: 'S1' });
    expect(path()).toBe('/homework');
    expect(rootStack()).toEqual(['(tabs)']);
  });

  // ARU-222: fails until the bug is fixed (no prompt: the tabs are pushed on top of Notes).
  it('ARU-222 row 12 over Notes with unsaved text: the discard prompt is asked; Keep editing leaves me on Notes and drops the tap', async () => {
    setStore(signedIn());
    notes.dirty = true;
    await start('/courses');
    await go(`/courses/${COURSE}/meetings/${MEETING}/notes`);
    await tap({ sham: 'reminder', kind: 'photo_deletion', to: 'S1' });
    expect(notes.asked).toBe(1);
    expect(path()).toBe(`/courses/${COURSE}/meetings/${MEETING}/notes`);
    // Keep editing = the prompt's repeat is never called. Nothing happens later either.
    await settle();
    expect(path()).toBe(`/courses/${COURSE}/meetings/${MEETING}/notes`);
    expect(notes.asked).toBe(1);
  });

  // ARU-222: fails until the bug is fixed.
  it('ARU-222 row 12 over Notes with unsaved text: Discard continues to the Homework tab, the screens above closed', async () => {
    setStore(signedIn());
    notes.dirty = true;
    await start('/courses');
    await go(`/courses/${COURSE}/meetings/${MEETING}/notes`);
    await tap({ sham: 'reminder', kind: 'photo_deletion', to: 'S1' });
    expect(notes.asked).toBe(1);
    notes.dirty = false;
    await act(async () => notes.repeat?.());
    await settle();
    expect(path()).toBe('/homework');
    expect(rootStack()).toEqual(['(tabs)']);
  });

  it('another row over Notes with unsaved text: opens on top with no prompt; the text is still there on back', async () => {
    setStore(signedIn());
    notes.dirty = true;
    await start('/courses');
    await go(`/courses/${COURSE}/meetings/${MEETING}/notes`);
    await tap({ kind: 'general_chat', to: 'S1' });
    expect(notes.asked).toBe(0);
    expect(path()).toBe('/general-chat');
    notes.dirty = false;
    await back();
    expect(path()).toBe(`/courses/${COURSE}/meetings/${MEETING}/notes`);
  });
});

describe('untrusted data never chooses the route', () => {
  it.each([
    ['url', { url: 'https://evil.example/x' }],
    ['screen', { screen: '/delete-account' }],
    ['path', { path: '/delete-workspace' }],
    ['href', { href: 'sham://reset-password' }],
    ['pathname + params', { pathname: '/roles', params: '{"id":"x"}' }],
  ])('a %s field next to a known kind is ignored: only the kind\'s own screen opens', async (_name, extra) => {
    setStore(signedIn());
    await start('/courses');
    await tap({ kind: 'general_chat', to: 'S1', ...extra });
    expect(path()).toBe('/general-chat');
    expect(visited).toEqual(['/courses', '/general-chat']);
  });

  it.each([
    ['only a url', { url: 'https://evil.example/x', to: 'S1' }],
    ['a route as the kind', { kind: '/delete-account', to: 'S1' }],
    ['a route in an id', { kind: 'homework_reviewed', to: 'S1', homework_id: `${HOMEWORK}/../../delete-account` }],
    ['a query in an id', { kind: 'new_homework', to: 'S1', assignment_id: `${ASSIGNMENT}&edit=1` }],
    ['an id that is an object', { kind: 'chat_message', to: 'S1', course_id: { toString: () => COURSE } }],
  ])('%s: nothing opens', async (_name, data) => {
    setStore(signedIn());
    await start('/courses');
    await tap(data);
    expect(path()).toBe('/courses');
    expect(visited).toEqual(['/courses']);
  });
});
