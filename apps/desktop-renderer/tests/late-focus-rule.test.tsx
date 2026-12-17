import type {
  ChatState,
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
      name: "the Calendar heading when the Calendar opens",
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
      name: "the custom workout sheet after Open Calendar and a slow custom read",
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
      name: "the Approve panel after the sidebar opened the Calendar and a slow Plan read",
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
      name: "the Approve panel after Open Calendar and a slow Plan read",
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
      name: "the workout's day after a Remove finishes",
      start: (user) => removing(user, running, "removed"),
      rows: [...ON_CALENDAR, ["the app's last landing", "moves"], ...LOST],
    },
    {
      name: "the workout's day after a Remove finishes while a Plan waits for Approve",
      start: (user) => removing(user, waiting, "removed"),
      rows: [...ON_CALENDAR, ["the app's last landing", "moves"], ...LOST],
    },
    {
      name: "the line that says why after a Remove fails",
      start: (user) => removing(user, running, "failed"),
      rows: [...ON_CALENDAR, ["the app's last landing", "moves"], ...LOST],
    },
    {
      name: "the Plan details sheet opened from Chat during a slow Plan read",
      start: planReadThenSheet(
        running,
        () => state().calendarActions?.openDetails(running().plan?.planId ?? ""),
        "[data-plan-details]",
      ),
      rows: [...AWAY, ["Next week Tabbed to", "stays"], ["the app's last landing", "moves"]],
    },
    {
      name: "a Plan workout sheet opened from Chat during a slow Plan read",
      start: planReadThenSheet(
        running,
        () => state().calendarActions?.openWorkout(workoutId(1), TODAY),
        "[data-workout-sheet]",
      ),
      rows: [...AWAY, ["Next week Tabbed to", "stays"], ["the app's last landing", "moves"]],
    },
    {
      name: "a changed workout's sheet opened from Chat during a slow Plan read",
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
      name: "the workout card's outcome line after a press",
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
      name: "the Sent line that arrives after the card closed",
      start: async () => {
        await sending();
        await show({});
        return {
          landing: () => document.querySelector('[role="log"]'),
          target: () => document.querySelector('[data-workout-line="card:workout:set-1"]'),
          release: () => show({ items: [SENT] }),
        };
      },
      rows: [...AWAY, ["the app's last landing", "moves"], ...LOST],
    },
  ]);
});
