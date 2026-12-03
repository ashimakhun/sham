// QA ARU-223 (homework checkers, part 1): gaps in aru223-homework-checkers.test.tsx.
// - Listeners page: who gets the checker actions or sees the "Checks homework" mark (AC 1, AC 2), on a teacher-owned
//   course too, the accessible name, Russian texts (ARU-231 turned the switch into the ⋯ sheet).
// - Edit course / Change owner refusals in Russian (AC 8).
// - Homework details: losing checker access on the next update shows "not found"; own homework is never checkable.
// - The real store (AC 10): a change in course_homework_checkers reloads homework; a failed checkers fetch keeps
//   what was known; setHomeworkChecker calls set_homework_checker and refuses a student before the network.
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import { Text } from "react-native";

import EditCourseScreen from "@/app/courses/[id]/edit";
import ListenersScreen from "@/app/courses/[id]/members";
import ChangeOwnerScreen from "@/app/courses/[id]/owner";
import HomeworkDetailScreen from "@/app/homework/[id]";
import { LanguageProvider } from "@/i18n/LanguageProvider";
import { StoreProvider, useStore } from "@/lib/store";
import type { Course, HomeworkChecker } from "@/lib/types";

import { courseA, fakeStore, hw, member, users } from "./helpers/fakeStore";
import { params, setStore, store as mockedStore } from "./helpers/mocks";

jest.mock("expo-router", () => require("./helpers/mocks").expoRouter);
jest.mock("expo-router/react-navigation", () => ({ useHeaderHeight: () => 0 }));
jest.mock("@/lib/confirm", () => ({
  confirmDestructive: jest.fn(async () => true),
}));

// The screens use the fake store; the "real store" tests below use the real provider (see mockUseReal).
let mockUseReal = false;
jest.mock("@/lib/store", () => {
  const real = jest.requireActual("@/lib/store");
  const fake = require("./helpers/mocks").store;
  return {
    ...real,
    useStore: (...a: unknown[]) =>
      mockUseReal ? real.useStore(...a) : fake.useStore(...a),
  };
});

// A is owned by M. Listeners of A: S1 (student), N and M2 (mentors). M2 checks A's homework.
const members = [member("A", "S1"), member("A", "N"), member("A", "M2")];
const checkers: HomeworkChecker[] = [{ courseId: "A", userId: "M2" }];
const opts = { courseMembers: members, homeworkCheckers: checkers };
const ru = (who: keyof typeof users, over = {}) => {
  const s = fakeStore(who, over);
  return { ...s, currentUser: { ...users[who], language: "ru" as const } };
};

beforeEach(() => {
  jest.clearAllMocks();
  mockUseReal = false;
  params.id = "A";
});

// ARU-231 replaced the switch with the ⋯ sheet (Make / Stop homework checker); the intent of each test is kept.
describe("AC 1 / AC 2: checker actions and mark on the Listeners page", () => {
  it("the owner gets a ⋯ named after the mentor and sees the mark on a checker's row", async () => {
    setStore(fakeStore("M", opts));
    await render(<ListenersScreen />);
    expect(screen.getByTestId("checker-mark-M2")).toBeTruthy();
    expect(screen.getByLabelText("More actions for Mentor Mo")).toBeTruthy();
    expect(screen.getByLabelText("More actions for Mentor Nina")).toBeTruthy();
  });

  it("a checker sees the mark on every checker's row, their own included, and no ⋯", async () => {
    setStore(
      fakeStore("M2", {
        ...opts,
        homeworkCheckers: [...checkers, { courseId: "A", userId: "N" }],
      }),
    );
    await render(<ListenersScreen />);
    expect(screen.getByTestId("checker-mark-M2")).toBeTruthy();
    expect(screen.getByTestId("checker-mark-N")).toBeTruthy();
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
  });

  it("a checker of another course sees no mark on this one", async () => {
    setStore(
      fakeStore("N", {
        ...opts,
        homeworkCheckers: [...checkers, { courseId: "B", userId: "N" }],
      }),
    );
    await render(<ListenersScreen />);
    expect(screen.queryByTestId("checker-mark-M2")).toBeNull();
    expect(screen.queryByText("Checks homework")).toBeNull();
  });

  it("a checker row of another course doesn't make a mentor this course's checker", async () => {
    setStore(
      fakeStore("M", {
        ...opts,
        homeworkCheckers: [{ courseId: "B", userId: "N" }],
      }),
    );
    await render(<ListenersScreen />);
    for (const id of ["N", "M2"]) {
      await fireEvent.press(screen.getByTestId(`listener-menu-${id}`));
      expect(screen.getByTestId("action-make-checker")).toBeTruthy();
      expect(screen.queryByTestId("action-stop-checker")).toBeNull();
      await fireEvent.press(screen.getByTestId("action-menu-backdrop"));
    }
  });

  it("edge: the teacher owns the course: the teacher gets the ⋯, a mentor gets none", async () => {
    const tc: Course = { ...courseA, createdById: "T" };
    setStore(fakeStore("T", { ...opts, courses: [tc] }));
    const view = await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId("listener-menu-N"));
    expect(screen.getByTestId("action-make-checker")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("action-menu-backdrop"));
    setStore(fakeStore("M", { ...opts, courses: [tc] }));
    await view.rerender(<ListenersScreen />);
    expect(screen.queryByTestId(/^listener-menu-/)).toBeNull();
  });

  it("while a checker save is on the way every ⋯ is disabled, so a double tap sends one save", async () => {
    let finish: () => void = () => {};
    const store = fakeStore("M", {
      ...opts,
      setHomeworkChecker: jest.fn(() => new Promise<void>((r) => (finish = r))),
    });
    setStore(store);
    await render(<ListenersScreen />);
    await fireEvent.press(screen.getByTestId("listener-menu-N"));
    await fireEvent.press(screen.getByTestId("action-make-checker"));
    expect(await screen.findByTestId("listener-busy-N")).toBeTruthy();
    expect(screen.getByTestId("listener-menu-M2").props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.press(screen.getByTestId("listener-menu-M2"));
    expect(screen.queryByTestId("action-menu")).toBeNull();
    await act(async () => finish());
    expect(store.setHomeworkChecker).toHaveBeenCalledTimes(1);
  });

  it("Russian: the ⋯'s accessible name, the sheet item and the mark", async () => {
    setStore(ru("M", opts));
    const view = await render(
      <LanguageProvider>
        <ListenersScreen />
      </LanguageProvider>,
    );
    expect(screen.getByLabelText("Другие действия: Mentor Mo")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("listener-menu-M2"));
    expect(screen.getByText("Снять с проверки")).toBeTruthy();
    await fireEvent.press(screen.getByTestId("action-menu-backdrop"));
    setStore(ru("M2", opts));
    await view.rerender(
      <LanguageProvider>
        <ListenersScreen />
      </LanguageProvider>,
    );
    expect(screen.getByText("Проверяет домашние задания")).toBeTruthy();
  });
});

describe("AC 8: refusals in Russian", () => {
  it("Edit course and Change owner tell a non-owner mentor who can", async () => {
    setStore(ru("N", opts));
    const view = await render(
      <LanguageProvider>
        <EditCourseScreen />
      </LanguageProvider>,
    );
    expect(screen.getByText("Нет доступа")).toBeTruthy();
    expect(
      screen.getByText(
        "Изменять курс могут только его преподаватель или учитель.",
      ),
    ).toBeTruthy();
    await view.rerender(
      <LanguageProvider>
        <ChangeOwnerScreen />
      </LanguageProvider>,
    );
    expect(
      screen.getByText(
        "Сменить преподавателя курса могут только его преподаватель или учитель.",
      ),
    ).toBeTruthy();
  });
});

describe("AC 4 / AC 7: homework details", () => {
  it('edge: a checker who stops being one sees "not found" on the next update', async () => {
    params.id = "h1";
    const item = hw({ id: "h1", courseId: "A" });
    setStore(fakeStore("M2", { ...opts, visibleHomework: [item] }));
    const view = await render(<HomeworkDetailScreen />);
    expect(
      screen.getByRole("button", { name: "✓ Mark as checked" }),
    ).toBeTruthy();
    setStore(
      fakeStore("M2", { ...opts, homeworkCheckers: [], visibleHomework: [] }),
    );
    await view.rerender(<HomeworkDetailScreen />);
    expect(screen.getByText("Homework not found")).toBeTruthy();
  });

  it("edge: a checker can't check homework they sent themselves", async () => {
    params.id = "h2";
    setStore(
      fakeStore("M2", {
        ...opts,
        visibleHomework: [hw({ id: "h2", courseId: "A", studentId: "M2" })],
      }),
    );
    await render(<HomeworkDetailScreen />);
    expect(
      screen.queryByRole("button", { name: "✓ Mark as checked" }),
    ).toBeNull();
  });

  it("the owner of another course (N owns B) can't check A's homework", async () => {
    params.id = "h1";
    setStore(
      fakeStore("N", {
        ...opts,
        visibleHomework: [hw({ id: "h1", courseId: "A" })],
      }),
    );
    await render(<HomeworkDetailScreen />);
    expect(
      screen.queryByRole("button", { name: "✓ Mark as checked" }),
    ).toBeNull();
  });
});

// ---- The real store against a fake Supabase client. -------------------------------------------------------------
type Row = Record<string, unknown>;
const mockDb = {
  me: "M2",
  tables: {} as Record<string, Row[]>,
  failTables: [] as string[],
  rpcs: [] as { name: string; args: unknown }[],
  handlers: [] as { table: string; cb: () => void }[],
};
jest.mock("@/lib/supabase", () => {
  const ok = (data: unknown) => Promise.resolve({ data, error: null });
  const query = (table: string): unknown => {
    const q: Record<string, unknown> = {};
    for (const m of [
      "select",
      "order",
      "eq",
      "insert",
      "delete",
      "update",
      "limit",
      "lt",
      "or",
      "in",
      "gte",
    ])
      q[m] = () => q;
    q.then = (
      resolve: (v: unknown) => unknown,
      reject: (e: unknown) => unknown,
    ) =>
      mockDb.failTables.includes(table)
        ? reject(new TypeError("Network request failed"))
        : resolve({ data: mockDb.tables[table] ?? [], error: null });
    return q;
  };
  const channel = () => {
    const c: Record<string, unknown> = {};
    c.on = (
      _e: string,
      filter: { table?: string } | undefined,
      cb: () => void,
    ) => {
      mockDb.handlers.push({ table: filter?.table ?? "", cb });
      return c;
    };
    c.subscribe = () => c;
    return c;
  };
  return {
    supabase: {
      auth: {
        getSession: () => ok({ session: { user: { id: mockDb.me } } }),
        onAuthStateChange: () => ({
          data: { subscription: { unsubscribe: () => {} } },
        }),
        getUser: () => ok({ user: { id: mockDb.me } }),
        signOut: () => Promise.resolve({ error: null }),
      },
      from: (table: string) => query(table),
      rpc: (name: string, args: unknown) => {
        mockDb.rpcs.push({ name, args });
        return ok(
          name.endsWith("unread_counts") || name.endsWith("unread_count")
            ? []
            : null,
        );
      },
      functions: { invoke: () => ok({ ok: true }) },
      channel,
      removeChannel: () => {},
      storage: { from: () => ({ createSignedUrls: () => ok([]) }) },
    },
  };
});

let real: ReturnType<typeof useStore>;
function Probe() {
  real = useStore();
  return <Text>{real.visibleHomework.length}</Text>;
}
const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await act(async () => {});
};
const hwRow = (id: string, student: string) => ({
  id,
  student_id: student,
  course_id: "A",
  title: id,
  status: "submitted",
  created_at: "2026-12-01T10:00:00Z",
});

describe("AC 10: the real store", () => {
  beforeEach(() => {
    mockUseReal = true;
    mockDb.me = "M2";
    mockDb.failTables = [];
    mockDb.rpcs = [];
    mockDb.handlers = [];
    mockDb.tables = {
      profiles: [
        {
          id: "M",
          full_name: "Mentor Max",
          role: "mentor",
          access_status: "approved",
        },
        {
          id: "M2",
          full_name: "Mentor Mo",
          role: "mentor",
          access_status: "approved",
        },
        {
          id: "S1",
          full_name: "Student Sam",
          role: "student",
          access_status: "approved",
        },
      ],
      courses: [
        {
          id: "A",
          title: "Algebra",
          description: "",
          created_by: "M",
          created_at: "2026-01-01",
        },
      ],
      course_members: [
        {
          course_id: "A",
          user_id: "S1",
          added_by: "M",
          added_at: "2026-01-01",
        },
        {
          course_id: "A",
          user_id: "M2",
          added_by: "M",
          added_at: "2026-01-01",
        },
      ],
      course_homework_checkers: [],
      homework: [],
    };
  });
  afterEach(() => {
    mockUseReal = false;
  });

  async function mount() {
    await render(
      <StoreProvider>
        <Probe />
      </StoreProvider>,
    );
    await flush();
  }
  const fire = async (table: string) => {
    const hs = mockDb.handlers.filter((h) => h.table === table);
    expect(hs.length).toBeGreaterThan(0);
    await act(async () => hs.forEach((h) => h.cb()));
    await flush();
  };

  it("subscribes to course_homework_checkers; a change reloads the homework (made a checker, then not)", async () => {
    await mount();
    expect(real.visibleHomework).toHaveLength(0);
    // The owner makes M2 a checker: RLS now returns A's homework, which no homework event announces.
    mockDb.tables.course_homework_checkers = [
      { course_id: "A", user_id: "M2" },
    ];
    mockDb.tables.homework = [hwRow("h1", "S1")];
    await fire("course_homework_checkers");
    expect(real.homeworkCheckers).toEqual([{ courseId: "A", userId: "M2" }]);
    expect(real.visibleHomework.map((h) => h.id)).toEqual(["h1"]);
    // And back.
    mockDb.tables.course_homework_checkers = [];
    mockDb.tables.homework = [];
    await fire("course_homework_checkers");
    expect(real.homeworkCheckers).toEqual([]);
    expect(real.visibleHomework).toHaveLength(0);
  });

  it("a failed checkers fetch (offline, or before 0088) keeps what was known and the rest still loads", async () => {
    mockDb.tables.course_homework_checkers = [
      { course_id: "A", user_id: "M2" },
    ];
    await mount();
    expect(real.homeworkCheckers).toHaveLength(1);
    mockDb.failTables = ["course_homework_checkers"];
    mockDb.tables.homework = [hwRow("h1", "S1")];
    await fire("course_members");
    expect(real.homeworkCheckers).toHaveLength(1);
    expect(real.visibleHomework).toHaveLength(1);
  });

  it("setHomeworkChecker calls set_homework_checker with course, member and checks", async () => {
    mockDb.me = "M";
    await mount();
    await act(async () => real.setHomeworkChecker("A", "M2", true));
    expect(mockDb.rpcs).toContainEqual({
      name: "set_homework_checker",
      args: { course: "A", member: "M2", checks: true },
    });
  });

  it("a student is refused before the network", async () => {
    mockDb.me = "S1";
    await mount();
    await expect(real.setHomeworkChecker("A", "M2", true)).rejects.toThrow();
    expect(mockDb.rpcs.some((r) => r.name === "set_homework_checker")).toBe(
      false,
    );
  });
});

// Keep the fake store module referenced (its useStore is what the screens use above).
void mockedStore;
