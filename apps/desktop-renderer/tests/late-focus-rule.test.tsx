import type {
  ChatPlan,
  ChatState,
  PlanChangeModel,
  TimelinePageItem,
  WorkoutCardItem,
  WorkoutCardView,
} from "@enduragent/coach-contract";
import { act, fireEvent, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { CalendarView } from "../src/ui/calendar/CalendarView";
import { ChatView } from "../src/ui/coach-chat/ChatView";
import { PlanChangeCard } from "../src/ui/coach-chat/plan-change/PlanChangeCard";
import { calendarRead, plan, week, workout, workoutId } from "./calendar-fixture";
import {
  calendarFocusHooks,
  connect,
  custom,
  customTile,
  heading,
  MONDAY,
  NAME,
  pressOpenCalendar,
  running,
  settled,
  sheetHeading,
  sidebarItem,
  state,
  TODAY,
  waiting,
} from "./calendar-late-focus-harness";
import { chatState, startChatOnScreen } from "./coach-chat-harness";
import { renderLocalized as render } from "./language-harness";

type Place =
  | "a sidebar item Tabbed to"
  | "a sidebar item pressed that did not start this"
  | "a Calendar tile Tabbed to"
  | "Next week Tabbed to"
  | "the text box, after Enter"
  | "the control that started this, Tabbed back to"
  | "the control that started this, still pressed"
  | "the app's last landing"
  | "the app's last landing, after the athlete left it for the page and came back"
  | "a control that turned disabled"
  | "nothing (<body>)";

type Row = readonly [Place, "stays" | "moves"];

interface Run {
  readonly release: () => Promise<void>;
  readonly target: () => Element | null;
  readonly landing?: () => Element | null;
  readonly opener?: () => HTMLElement;
}

interface Site {
  readonly name: string;
  readonly start: (user: UserEvent) => Promise<Run>;
  readonly rows: readonly Row[];
}

const added: Element[] = [];
const keep = <T extends Element>(element: T): T => {
  added.push(element);
  return element;
};

function button(text: string, inside: HTMLElement = document.body): HTMLButtonElement {
  const control = document.createElement("button");
  control.textContent = text;
  inside.append(control);
  keep(control);
  return control;
}

function textBox(): HTMLElement {
  const box = document.getElementById("message");
  if (box !== null) return box;
  const made = document.createElement("textarea");
  document.body.append(made);
  return keep(made);
}

async function put(place: Place, run: Run, user: UserEvent): Promise<Element | null> {
  switch (place) {
    case "a sidebar item Tabbed to": {
      const item = button("Settings", keep(document.createElement("nav")));
      document.body.append(item.parentElement as HTMLElement);
      item.focus();
      return item;
    }
    case "a sidebar item pressed that did not start this": {
      const item = button("Settings", keep(document.createElement("nav")));
      document.body.append(item.parentElement as HTMLElement);
      item.focus();
      await user.keyboard("{Enter}");
      return item;
    }
    case "a Calendar tile Tabbed to": {
      const tile = document.querySelector<HTMLElement>(`[data-workout-id="${workoutId(1)}"]`);
      tile?.focus();
      return tile;
    }
    case "Next week Tabbed to": {
      const next = screen.getByRole("button", { name: "Next week" });
      next.focus();
      return next;
    }
    case "the text box, after Enter": {
      const box = textBox();
      box.focus();
      await user.keyboard("{Enter}");
      return box;
    }
    case "the control that started this, Tabbed back to": {
      textBox().focus();
      const opener = run.opener?.() ?? null;
      opener?.focus();
      return opener;
    }
    case "the control that started this, still pressed": {
      const opener = run.opener?.() ?? null;
      expect(opener).not.toBeNull();
      expect(document.activeElement).toBe(opener);
      return opener;
    }
    case "the app's last landing": {
      const landing = run.landing?.() ?? null;
      expect(landing).not.toBeNull();
      expect(document.activeElement).toBe(landing);
      return landing;
    }
    case "the app's last landing, after the athlete left it for the page and came back": {
      const landing = run.landing?.() ?? null;
      expect(landing).not.toBeNull();
      await user.click(keep(document.body.appendChild(document.createElement("div"))));
      expect(document.activeElement).toBe(document.body);
      await user.click(landing as Element);
      expect(document.activeElement).toBe(landing);
      return landing;
    }
    case "a control that turned disabled": {
      const control = button("Off soon");
      control.focus();
      control.disabled = true;
      return null;
    }
    case "nothing (<body>)":
      (document.activeElement as HTMLElement | null)?.blur();
      return null;
  }
}

function tableOf(sites: readonly Site[]): void {
  describe.each(sites)("$name", (site) => {
    it.each(site.rows)("focus on %s %s", async (place, expected) => {
      const user = userEvent.setup();
      const run = await site.start(user);
      const kept = await put(place, run, user);
      const moves: Element[] = [];
      const record = (event: FocusEvent) => {
        if (event.target instanceof Element) moves.push(event.target);
      };
      document.addEventListener("focusin", record);
      await run.release();
      document.removeEventListener("focusin", record);
      if (expected === "stays") {
        expect(kept).not.toBeNull();
        expect(document.activeElement).toBe(kept);
        expect(moves).toEqual([]);
      } else {
        const target = run.target();
        expect(target).not.toBeNull();
        expect(document.activeElement).toBe(target);
        expect(moves).toEqual([target]);
      }
    });
  });
}

afterEach(() => {
  for (const element of added.splice(0)) element.remove();
});

const AWAY: readonly Row[] = [
  ["a sidebar item Tabbed to", "stays"],
  ["a sidebar item pressed that did not start this", "stays"],
  ["the text box, after Enter", "stays"],
];
const ON_CALENDAR: readonly Row[] = [
  ...AWAY,
  ["a Calendar tile Tabbed to", "stays"],
  ["Next week Tabbed to", "stays"],
];
const LOST: readonly Row[] = [
  ["a control that turned disabled", "moves"],
  ["nothing (<body>)", "moves"],
];

const changed = () =>
  calendarRead(
    TODAY,
    plan(
      MONDAY,
      [week(1, MONDAY)],
      [
        workout(1, TODAY, {
          copy: {
            kind: "changed-in-intervals",
            change: "edited",
            toDateKey: null,
            name: "Endurance 1",
            durationS: 2_700,
          },
        }),
      ],
      { currentWeek: 1 },
    ),
  );

const fromChat = (open: () => void) => {
  const chatButton = document.createElement("button");
  document.body.append(chatButton);
  chatButton.focus();
  act(open);
  chatButton.remove();
};

const planReadThenSheet = (
  read: typeof running,
  open: () => void,
  sheet: string,
): Site["start"] => {
  return async () => {
    const wired = connect(read, []);
    wired.planRead.hold = true;
    fromChat(open);
    render(<CalendarView />);
    await settled();
    return {
      landing: heading,
      target: () => document.querySelector(`${sheet} h2`),
      release: async () => {
        act(() => wired.planRead.release(read()));
        await settled();
      },
    };
  };
};

async function removing(user: UserEvent, read: typeof running, outcome: "removed" | "failed") {
  const wired = connect(read);
  act(() => state().setActiveView("calendar"));
  render(<CalendarView />);
  await settled();
  const tile = customTile();
  if (tile === null) throw new Error("no custom tile");
  await user.click(tile);
  await settled();
  const sheet = screen.getByRole("dialog", { name: NAME });
  await user.click(within(sheet).getByRole("button", { name: "Remove…" }));
  wired.remove.hold = true;
  await user.click(within(sheet).getByRole("button", { name: "Remove" }));
  await settled();
  const question = within(sheet).getByText("Remove this workout from intervals.icu?", {
    exact: false,
  });
  const day = () => document.querySelector(`[role="cell"][data-date-key="${TODAY}"]`);
  return {
    landing: () => question,
    target: outcome === "removed" ? day : () => sheet.querySelector('[role="alert"]'),
    release: async () => {
      act(() =>
        wired.remove.release(
          outcome === "removed"
            ? { status: "removed" }
            : { status: "refused", reason: "unreachable" },
        ),
      );
      await settled();
    },
  } satisfies Run;
}

describe("a late focus move on the Calendar", () => {
  calendarFocusHooks();

  tableOf([
    {
      name: "Calendar heading on arrival",
      start: async (user) => {
        const wired = connect(running, []);
        const { sidebar } = sidebarItem();
        keep(sidebar.parentElement as HTMLElement);
        sidebar.focus();
        await user.keyboard("{Enter}");
        return {
          opener: () => sidebar,
          target: heading,
          release: async () => {
            act(() => state().setActiveView("calendar"));
            render(<CalendarView />);
            await settled();
            expect(wired.planRead.reads()).toBeGreaterThan(0);
          },
        };
      },
      rows: [...AWAY, ["the control that started this, still pressed", "stays"], ...LOST],
    },
    {
      name: "custom sheet, Open Calendar, slow custom read",
      start: async () => {
        const wired = connect(running);
        wired.customRead.hold = true;
        pressOpenCalendar();
        render(<CalendarView />);
        await settled();
        return {
          landing: heading,
          target: sheetHeading,
          release: async () => {
            act(() => wired.customRead.release({ status: "read", workouts: [custom()] }));
            await settled();
          },
        };
      },
      rows: [...ON_CALENDAR, ["the app's last landing", "moves"], ...LOST],
    },
    {
      name: "Approve panel, sidebar opened the Calendar",
      start: async (user) => {
        const wired = connect(waiting, []);
        wired.planRead.hold = true;
        const { sidebar } = sidebarItem();
        keep(sidebar.parentElement as HTMLElement);
        sidebar.focus();
        await user.keyboard("{Enter}");
        act(() => state().setActiveView("calendar"));
        render(<CalendarView />);
        await settled();
        return {
          opener: () => sidebar,
          target: () => document.querySelector("[data-approve-sheet] h2"),
          release: async () => {
            act(() => wired.planRead.release(waiting()));
            await settled();
          },
        };
      },
      rows: [
        ...AWAY,
        ["Next week Tabbed to", "stays"],
        ["the control that started this, Tabbed back to", "stays"],
        ["the control that started this, still pressed", "moves"],
        ...LOST,
      ],
    },
    {
      name: "Approve panel, Open Calendar from Chat",
      start: async () => {
        const wired = connect(waiting, []);
        wired.planRead.hold = true;
        pressOpenCalendar();
        render(<CalendarView />);
        await settled();
        return {
          landing: heading,
          target: () => document.querySelector("[data-approve-sheet] h2"),
          release: async () => {
            act(() => wired.planRead.release(waiting()));
            await settled();
          },
        };
      },
      rows: [["the app's last landing", "stays"], ...LOST],
    },
    {
      name: "day after Remove, Plan running",
      start: (user) => removing(user, running, "removed"),
      rows: [...ON_CALENDAR, ["the app's last landing", "moves"], ...LOST],
    },
    {
      name: "day after Remove, Plan waits for Approve",
      start: (user) => removing(user, waiting, "removed"),
      rows: [...ON_CALENDAR, ["the app's last landing", "moves"], ...LOST],
    },
    {
      name: "failure line after a Remove fails",
      start: (user) => removing(user, running, "failed"),
      rows: [...ON_CALENDAR, ["the app's last landing", "moves"], ...LOST],
    },
    {
      name: "Plan details from Chat, slow Plan read",
      start: planReadThenSheet(
        running,
        () => state().calendarActions?.openDetails(running().plan?.planId ?? ""),
        "[data-plan-details]",
      ),
      rows: [...AWAY, ["Next week Tabbed to", "stays"], ["the app's last landing", "moves"]],
    },
    {
      name: "Plan workout from Chat, slow Plan read",
      start: planReadThenSheet(
        running,
        () => state().calendarActions?.openWorkout(workoutId(1), TODAY),
        "[data-workout-sheet]",
      ),
      rows: [...AWAY, ["Next week Tabbed to", "stays"], ["the app's last landing", "moves"]],
    },
    {
      name: "changed workout from Chat, slow Plan read",
      start: planReadThenSheet(
        changed,
        () => state().calendarActions?.openWorkout(workoutId(1), TODAY),
        "[data-change-sheet]",
      ),
      rows: [...AWAY, ["Next week Tabbed to", "stays"], ["the app's last landing", "moves"]],
    },
  ]);
});

const RIDE: WorkoutCardItem = {
  id: "workout-1",
  change: "create",
  sport: "cycling",
  before: null,
  after: {
    name: "Easy spin",
    date: "1998-12-09",
    durationSeconds: 3_000,
    trainingLoad: null,
    description: null,
    power: null,
    steps: [],
  },
  mismatch: null,
  delivery: "not-tried",
};
const view = (state: WorkoutCardView["state"]): WorkoutCardView => ({
  setId: "set-1",
  revision: 1,
  entrySeq: null,
  workouts: [RIDE],
  state,
});
const SENT: TimelinePageItem = {
  seq: 9,
  localDay: "1998-12-08",
  entry: {
    kind: "card-resolved",
    recordedAt: "1998-12-08T08:00:00.000Z",
    cardId: "card:workout:set-1",
    resolution: {
      answer: "workout-sent",
      workouts: [
        { change: "create", name: "Easy spin", date: "1998-12-09", durationS: 3_000, sent: true },
      ],
    },
  },
} as TimelinePageItem;

describe("a late focus move in Chat", () => {
  let chat: ReturnType<typeof startChatOnScreen>;
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    chat = startChatOnScreen();
    render(<ChatView />);
  });
  afterEach(() => {
    chat.close();
    vi.unstubAllGlobals();
    useEnduragentStore.setState({ activeView: "chat" });
  });

  const show = (values: Partial<ChatState>) =>
    act(() => chat.show(chatState({ today: "1998-12-08", workout: null, ...values })));
  const sending = async () => {
    await show({ workout: view({ kind: "ready", note: "none" }) });
    const card = document.querySelector<HTMLElement>('[data-coach-card="workout"]');
    if (card === null) throw new Error("no workout card on the screen");
    const send = within(card).getByRole("button", { name: "Send to intervals.icu" });
    send.focus();
    fireEvent.click(send);
    await act(async () => undefined);
    await show({ workout: view({ kind: "sending", done: 0 }) });
    return { card, send };
  };

  tableOf([
    {
      name: "card outcome line after a press",
      start: async () => {
        const { card, send } = await sending();
        return {
          opener: () => send,
          target: () => card.querySelector("[data-outcome]"),
          release: () => show({ workout: view({ kind: "ready", note: "unreachable" }) }),
        };
      },
      rows: [
        ...AWAY,
        ["the control that started this, Tabbed back to", "stays"],
        ["the control that started this, still pressed", "moves"],
        ...LOST,
      ],
    },
    {
      name: "Sent line after the card closed",
      start: async () => {
        await sending();
        await show({});
        return {
          landing: () => document.querySelector('[role="log"]'),
          target: () => document.querySelector('[data-workout-line="card:workout:set-1"]'),
          release: () => show({ items: [SENT] }),
        };
      },
      rows: [
        ...AWAY,
        ["the app's last landing", "moves"],
        ["the app's last landing, after the athlete left it for the page and came back", "stays"],
        ...LOST,
      ],
    },
  ]);
});

const CHANGE_ID = "01J00000000000000000000CHG";
const shorter = (id: string, date: string) => {
  const ride = (minutes: number) => ({
    id,
    name: "Easy ride",
    kind: "endurance",
    date,
    minutes,
    pinned: false,
    guidance: "",
    power: null,
  });
  return { workoutId: id, before: ride(45), after: ride(30) };
};
const totals = (minutes: number) => ({ plan: minutes, weeks: [{ number: 1, minutes }] });
const ONE_WORKOUT = {
  changeId: CHANGE_ID,
  planId: "01J00000000000000000000PLN",
  baseRevisionNumber: 1,
  status: "pending",
  title: "Shorter Friday",
  intent: { kind: "weekday-duration", day: 3, minutes: 30 },
  diff: [shorter("w3", "2031-05-16")],
  totals: { before: totals(600), after: totals(450) },
  supersedes: null,
  supersededBy: null,
  resultRevisionNumber: null,
  undo: null,
  confidence: "Moderate confidence.",
  premises: [],
} as unknown as PlanChangeModel;
const TWO_WORKOUTS = {
  ...ONE_WORKOUT,
  title: "Limit weekday duration",
  diff: [shorter("w1", "2031-05-14"), shorter("w2", "2031-05-21")],
} as PlanChangeModel;
const withChange = (change: PlanChangeModel) =>
  ({
    calendarConnected: false,
    changesPaused: null,
    creation: null,
    active: {
      planId: change.planId,
      version: 3,
      name: "General fitness",
      start: "2031-05-05",
      end: "2031-06-01",
      weeks: 4,
      status: "active",
      todayChoice: null,
    },
    pending: [change],
    decided: [],
  }) as unknown as ChatPlan;

describe("a late focus move after a Plan Change card closes", () => {
  let chat: ReturnType<typeof startChatOnScreen>;
  beforeEach(() => {
    chat = startChatOnScreen();
  });
  afterEach(() => chat.close());

  const showing = async (change: PlanChangeModel) => {
    const box = keep(document.createElement("textarea"));
    box.id = "message";
    document.body.append(box);
    let answer = () => {};
    chat.coach.answer = (method, params) => {
      if (method !== "plan_change.apply") return {};
      const cancel = (params as { decision: string }).decision === "cancel";
      return new Promise((resolve) => {
        answer = () =>
          resolve(
            cancel
              ? { status: "cancelled", changeId: CHANGE_ID, version: 4 }
              : {
                  status: "applied",
                  changeId: CHANGE_ID,
                  revisionNumber: 2,
                  version: 4,
                  intervals: "not-connected",
                },
          );
      });
    };
    await act(() => chat.show(chatState({ plan: withChange(change) } as Partial<ChatState>)));
    render(
      <div role="log" tabIndex={0}>
        <PlanChangeCard changeId={CHANGE_ID} />
      </div>,
    );
    return { box, answer: () => answer() };
  };
  const close = (change: PlanChangeModel) =>
    act(() =>
      chat.show(chatState({ plan: { ...withChange(change), pending: [] } } as Partial<ChatState>)),
    );
  const pressing =
    (change: PlanChangeModel, name: string): Site["start"] =>
    async (user) => {
      const { box, answer } = await showing(change);
      const pressed = screen.getByRole("button", { name });
      pressed.focus();
      await user.keyboard("{Enter}");
      await act(async () => undefined);
      expect(pressed.getAttribute("aria-disabled")).toBe("true");
      return {
        opener: () => pressed,
        target: () => box,
        release: async () => {
          await act(async () => answer());
          await act(async () => undefined);
        },
      };
    };
  const closedFirst =
    (change: PlanChangeModel, name: string): Site["start"] =>
    async (user) => {
      const run = await pressing(change, name)(user);
      await close(change);
      return { ...run, landing: () => screen.getByRole("log") };
    };
  const rows: readonly Row[] = [
    ...AWAY,
    ["the control that started this, Tabbed back to", "stays"],
    ["the control that started this, still pressed", "moves"],
    ...LOST,
  ];
  const landed: readonly Row[] = [
    ["the app's last landing", "moves"],
    ["the app's last landing, after the athlete left it for the page and came back", "stays"],
  ];

  it.each([
    { change: ONE_WORKOUT, name: "Approve" },
    { change: ONE_WORKOUT, name: "Not now" },
    { change: TWO_WORKOUTS, name: "Apply to Plan" },
    { change: TWO_WORKOUTS, name: "Cancel" },
  ])(
    "the card closing before $name is answered holds focus on the log, then the text box takes it",
    async ({ change, name }) => {
      const run = await pressing(change, name)(userEvent.setup());
      const log = screen.getByRole("log");
      const moves: Element[] = [];
      const record = (event: FocusEvent) => {
        if (event.target instanceof Element) moves.push(event.target);
      };
      document.addEventListener("focusin", record);
      await close(change);
      const held = document.activeElement;
      await run.release();
      document.removeEventListener("focusin", record);
      expect(held).toBe(log);
      expect(document.activeElement).toBe(run.target());
      expect(moves).toEqual([log, run.target()]);
      expect(log.hasAttribute("data-focus-hold")).toBe(false);
    },
  );

  it.each([
    { change: ONE_WORKOUT, press: "Approve", away: "a sidebar item" },
    { change: TWO_WORKOUTS, press: "Apply to Plan", away: "a sidebar item" },
    { change: ONE_WORKOUT, press: "no press", away: "the text box" },
  ])(
    "the card closing while focus is on $away after $press leaves it there with no hold on the log",
    async ({ change, press, away }) => {
      const user = userEvent.setup();
      const { box, answer } = await showing(change);
      if (press !== "no press") {
        screen.getByRole("button", { name: press }).focus();
        await user.keyboard("{Enter}");
        await act(async () => undefined);
      }
      const nav = keep(document.createElement("nav"));
      document.body.append(nav);
      const spot = away === "the text box" ? box : button("Settings", nav);
      spot.focus();
      await close(change);
      await act(async () => answer());
      await act(async () => undefined);
      expect(document.activeElement).toBe(spot);
      expect(screen.getByRole("log").hasAttribute("data-focus-hold")).toBe(false);
    },
  );

  tableOf([
    { name: "one-workout card, Approve", start: pressing(ONE_WORKOUT, "Approve"), rows },
    { name: "one-workout card, Not now", start: pressing(ONE_WORKOUT, "Not now"), rows },
    { name: "full card, Apply to Plan", start: pressing(TWO_WORKOUTS, "Apply to Plan"), rows },
    { name: "full card, Cancel", start: pressing(TWO_WORKOUTS, "Cancel"), rows },
    {
      name: "one-workout card closed before Approve is answered",
      start: closedFirst(ONE_WORKOUT, "Approve"),
      rows: landed,
    },
    {
      name: "full card closed before Apply to Plan is answered",
      start: closedFirst(TWO_WORKOUTS, "Apply to Plan"),
      rows: landed,
    },
  ]);
});
