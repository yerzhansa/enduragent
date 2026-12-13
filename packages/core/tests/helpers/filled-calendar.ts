import type { EventInput, IntervalsClient } from "intervals-icu-api";

export const FIRST_ACCOUNT = "i1001";
export const SECOND_ACCOUNT = "i2002";

export interface FilledEvent extends EventInput {
  readonly id: number;
}

type Fate =
  | "lose-the-answer"
  | "never-arrives"
  | "arrives-late"
  | "refuse"
  | "the-app-quits-first"
  | "the-app-quits-after";

export interface CalendarWrite {
  readonly account: string;
  readonly kind: "create" | "update" | "delete";
  readonly input: EventInput | null;
  readonly upsertOnUid: boolean;
}

const refused = { ok: false, error: { kind: "Http", status: 400, body: null } } as const;
const notFound = { ok: false, error: { kind: "NotFound", status: 404, body: null } } as const;

function filled(event: FilledEvent): FilledEvent {
  return {
    ...event,
    movingTime: event.movingTime ?? 1_800,
    icuTrainingLoad: event.icuTrainingLoad ?? 41,
    workoutDoc: event.workoutDoc ?? ({ steps: [{ duration: 600 }], description: "" } as never),
  };
}

/**
 * Acts like intervals.icu: it fills in steps, load and duration, keeps the `uid`, can deliver a
 * write late, and can lose a write or its answer.
 */
export function filledCalendar() {
  const calendars = new Map<string, Map<number, FilledEvent>>();
  const tried: CalendarWrite[] = [];
  const looks: string[] = [];
  const late: (() => void)[] = [];
  const fates: (Fate | null)[] = [];
  const log: string[] = [];
  let nextId = 900;
  const now = {
    account: FIRST_ACCOUNT as string | null,
    online: true,
    beforeWrite: undefined as (() => void | Promise<void>) | undefined,
  };
  const eventsOf = (account: string) => {
    const events = calendars.get(account) ?? new Map<number, FilledEvent>();
    calendars.set(account, events);
    return events;
  };
  const add = (account: string, input: EventInput): FilledEvent => {
    const event = filled({ ...input, id: nextId++ });
    eventsOf(account).set(event.id, event);
    return event;
  };

  const connect = (account: string) => {
    const online = () => {
      if (!now.online) throw new TypeError("fetch failed");
    };
    const write = async <T>(
      entry: Omit<CalendarWrite, "account">,
      land: () => T,
    ): Promise<{ ok: true; value: T } | typeof refused> => {
      online();
      await now.beforeWrite?.();
      tried.push({ account, ...entry });
      log.push(`write ${account}`);
      const fate = fates.shift() ?? null;
      if (fate === "refuse") return refused;
      if (fate === "arrives-late") late.push(land);
      if (fate === "lose-the-answer" || fate === "the-app-quits-after") land();
      if (fate?.startsWith("the-app-quits")) return new Promise(() => undefined);
      if (fate !== null) throw new TypeError("The answer was lost.");
      return { ok: true, value: land() };
    };
    return {
      athlete: {
        get: async () => {
          online();
          log.push(`account ${account}`);
          return { ok: true, value: { id: account } };
        },
      },
      events: {
        list: async ({ oldest, newest }: { oldest: string; newest: string }) => {
          online();
          looks.push(account);
          return {
            ok: true,
            value: [...eventsOf(account).values()].filter((event) => {
              const date = (event.startDateLocal ?? "").slice(0, 10);
              return date >= oldest && date <= newest;
            }),
          };
        },
        get: async (id: number) => {
          online();
          looks.push(account);
          const event = eventsOf(account).get(id);
          return event === undefined ? notFound : { ok: true, value: event };
        },
        create: (input: EventInput, options: { readonly upsertOnUid?: boolean } = {}) =>
          write({ kind: "create", input, upsertOnUid: options.upsertOnUid === true }, () => {
            const same =
              options.upsertOnUid === true && input.uid !== undefined
                ? [...eventsOf(account).values()].find((event) => event.uid === input.uid)
                : undefined;
            if (same === undefined) return add(account, input);
            const event = filled({ ...same, ...input, id: same.id });
            eventsOf(account).set(event.id, event);
            return event;
          }),
        update: (id: number, input: EventInput) =>
          write({ kind: "update", input, upsertOnUid: false }, () => {
            const event = filled({ ...eventsOf(account).get(id), ...input, id });
            eventsOf(account).set(id, event);
            return event;
          }),
        delete: (id: number) =>
          write({ kind: "delete", input: null, upsertOnUid: false }, () => {
            eventsOf(account).delete(id);
            return {};
          }),
      },
    } as unknown as IntervalsClient;
  };

  return {
    now,
    tried,
    looks,
    log,
    client: () => (now.account === null ? null : connect(now.account)),
    add: (input: EventInput, account = FIRST_ACCOUNT) => add(account, input),
    events: (account = FIRST_ACCOUNT) => [...eventsOf(account).values()],
    edit(id: number, change: Partial<FilledEvent>, account = FIRST_ACCOUNT) {
      const event = eventsOf(account).get(id);
      if (event === undefined) throw new Error("The calendar does not have this workout.");
      eventsOf(account).set(id, { ...event, ...change });
    },
    remove: (id: number, account = FIRST_ACCOUNT) => eventsOf(account).delete(id),
    nextWrites: (...next: (Fate | null)[]) => void fates.push(...next),
    deliverLateWrites: () => late.splice(0).forEach((land) => land()),
  };
}

export type FilledCalendar = ReturnType<typeof filledCalendar>;
