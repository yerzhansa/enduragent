import { writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Locator, type Page } from "@playwright/test";
import { approveIntervalsSignIn } from "./intervals-runtime-fake.js";
import type { StubReply } from "./real-coach-app.js";

export const ACCOUNT = "i1001";

export type Fate = "lands" | "refuse" | "lose-the-answer" | "hold" | "hold-then-fail";

export interface CalendarEvent {
  readonly id: number;
  readonly [field: string]: unknown;
}

export interface CalendarWrite {
  readonly method: string;
  readonly name: string | null;
}

export class ServedAnswer {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {}
}

export function activityNotFound(id: string): ServedAnswer {
  return new ServedAnswer(404, { status: 404, error: `Activity ${id} not found` });
}

const PRELOAD = `
const { pathToFileURL } = require("node:url");
const origin = process.env.ENDURAGENT_TEST_INTERVALS_ORIGIN;
if (!origin || new URL(origin).hostname !== "127.0.0.1") throw new Error("no local intervals.icu fake");
process.env.NODE_OPTIONS = "--import=" + pathToFileURL(__filename).href;
const passThrough = globalThis.fetch;
const local = new Set(["127.0.0.1", "localhost", "[::1]"]);
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "intervals.icu") {
    const to = new URL(url.pathname + url.search, origin);
    return passThrough(input instanceof Request ? new Request(to, input) : to, init);
  }
  if (local.has(url.hostname)) return passThrough(input, init);
  throw new TypeError("This test allows no network outside 127.0.0.1: " + url.host);
};
void passThrough(new URL("/__loaded/" + (process.type || "node"), origin)).catch(() => undefined);
`;

function filled(body: Record<string, unknown>, id: number): CalendarEvent {
  return {
    ...body,
    id,
    uid: `given-by-the-calendar-${id}`,
    moving_time: body.moving_time ?? 1_800,
    icu_training_load: body.icu_training_load ?? 41,
    workout_doc: body.workout_doc ?? { steps: [{ duration: 600 }], description: "" },
  };
}

function json(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(value));
}

async function bodyOf(request: IncomingMessage): Promise<Record<string, unknown>> {
  let text = "";
  for await (const chunk of request) text += String(chunk);
  return text === "" ? {} : (JSON.parse(text) as Record<string, unknown>);
}

export class WorkoutCalendarFake {
  readonly events = new Map<number, CalendarEvent>();
  readonly writes: CalendarWrite[] = [];
  readonly loadedIn: string[] = [];
  readonly asked: string[] = [];
  readonly delivered: string[] = [];
  authorizeLog = "";
  probes = 0;
  private readonly served: {
    readonly path: RegExp;
    readonly answer: (url: URL) => unknown;
  }[] = [];
  private readonly fates: Fate[] = [];
  private readonly held: (() => void)[] = [];
  private heldRead: {
    readonly id: number;
    readonly released: Promise<void>;
    readonly reached: () => void;
  } | null = null;
  private heldList: { readonly released: Promise<void>; readonly reached: () => void } | null =
    null;
  private static readonly calendarRead = (url: URL): boolean =>
    url.searchParams.get("oldest") !== url.searchParams.get("newest") &&
    !url.searchParams.has("category");
  private nextId = 900;
  private server: Server | undefined;
  private origin = "";
  private preload = "";

  async prepare(home: string): Promise<void> {
    this.server = createServer((request, response) => void this.answer(request, response));
    await new Promise<void>((ready) => this.server?.listen(0, "127.0.0.1", ready));
    this.origin = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    this.preload = join(home, "intervals-fake-preload.cjs");
    this.authorizeLog = join(home, "intervals-authorize.log");
    await writeFile(this.preload, PRELOAD);
  }

  launch(): { readonly environment: Record<string, string>; readonly nodeArguments: string[] } {
    return {
      environment: {
        ENDURAGENT_TEST_INTERVALS_ORIGIN: this.origin,
        ENDURAGENT_ACCEPTANCE_INTERVALS_AUTHORIZE_LOG: this.authorizeLog,
      },
      nodeArguments: ["-r", this.preload],
    };
  }

  serve(path: RegExp, answer: (url: URL) => unknown): void {
    this.served.push({ path, answer });
  }

  serveActivities(listed: () => readonly { readonly start_date_local: string }[]): void {
    this.serve(/^\/api\/v1\/athlete\/[^/]+\/activities$/u, (url) => {
      const oldest = (url.searchParams.get("oldest") ?? "").slice(0, 10);
      const newest = (url.searchParams.get("newest") ?? "9999").slice(0, 10);
      return listed().filter(({ start_date_local }) => {
        const day = start_date_local.slice(0, 10);
        return day >= oldest && day <= newest;
      });
    });
  }

  requestsFor(path: RegExp): number {
    return this.asked.filter((asked) => path.test(asked)).length;
  }

  nextWrites(...fates: Fate[]): void {
    this.fates.push(...fates);
  }

  holdNextRead(id: number, released: Promise<void>): { readonly reached: Promise<void> } {
    let reached: () => void = () => undefined;
    const arrived = new Promise<void>((resolve) => (reached = resolve));
    this.heldRead = { id, released, reached };
    return { reached: arrived };
  }

  holdNextList(released: Promise<void>): { readonly reached: Promise<void> } {
    let reached: () => void = () => undefined;
    const arrived = new Promise<void>((resolve) => (reached = resolve));
    const hold = { released, reached };
    this.heldList = hold;
    void released.then(() => {
      if (this.heldList === hold) this.heldList = null;
    });
    return { reached: arrived };
  }

  deliverHeld(): void {
    for (const land of this.held.splice(0)) land();
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise<void>((closed) =>
      this.server ? this.server.close(() => closed()) : closed(),
    );
  }

  private async answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = new URL(request.url ?? "/", this.origin);
    const path = url.pathname;
    if (path.startsWith("/__loaded/")) {
      this.loadedIn.push(path.slice("/__loaded/".length));
      return json(response, 200, {});
    }
    const served =
      request.method === "GET" ? this.served.find((entry) => entry.path.test(path)) : undefined;
    if (served !== undefined) {
      this.asked.push(path);
      const body = await served.answer(url);
      response.once("finish", () => this.delivered.push(path));
      if (body instanceof ServedAnswer) return json(response, body.status, body.body);
      if (body === undefined) return json(response, 404, { error: "not found" });
      if (!(body instanceof Uint8Array)) return json(response, 200, body);
      response.writeHead(200, { "content-type": "application/octet-stream" });
      response.end(body);
      return;
    }
    const events = /^\/api\/v1\/athlete\/[^/]+\/events(?:\/(\d+))?$/u.exec(path);
    if (events !== null) return this.calendar(request, response, url, events[1]);
    if (/^\/api\/v1\/athlete\/[^/]+$/u.test(path)) {
      this.probes += 1;
      return json(response, 200, {
        id: ACCOUNT,
        name: "Synthetic Athlete",
        sportSettings: [
          {
            id: 1,
            athlete_id: ACCOUNT,
            types: ["Ride"],
            updated: "1998-01-01T00:00:00Z",
            ftp: 250,
          },
        ],
      });
    }
    if (request.method === "GET") return json(response, 200, []);
    return json(response, 404, { error: "not in the fake" });
  }

  private async calendar(
    request: IncomingMessage,
    response: ServerResponse,
    url: URL,
    eventId: string | undefined,
  ): Promise<void> {
    const method = request.method ?? "GET";
    const id = eventId === undefined ? null : Number(eventId);
    if (method === "GET" && id === null) {
      const held = this.heldList;
      if (held !== null && WorkoutCalendarFake.calendarRead(url)) {
        held.reached();
        await held.released;
      }
      const oldest = url.searchParams.get("oldest") ?? "";
      const newest = url.searchParams.get("newest") ?? "9999";
      const shown = [...this.events.values()].filter((event) => {
        const day = String(event.start_date_local ?? "").slice(0, 10);
        return day >= oldest.slice(0, 10) && day <= newest.slice(0, 10);
      });
      return json(response, 200, shown);
    }
    if (method === "GET" && id !== null) {
      const held = this.heldRead;
      if (held?.id === id) {
        this.heldRead = null;
        held.reached();
        await held.released;
      }
      const event = this.events.get(id);
      return event === undefined ? json(response, 404, {}) : json(response, 200, event);
    }
    const body = method === "DELETE" ? {} : await bodyOf(request);
    const name =
      typeof body.name === "string"
        ? body.name
        : id === null
          ? null
          : String(this.events.get(id)?.name ?? null);
    this.writes.push({ method, name });
    const land = (): CalendarEvent | null => {
      if (method === "DELETE" && id !== null) {
        this.events.delete(id);
        return null;
      }
      const event = filled({ ...this.events.get(id ?? -1), ...body }, id ?? this.nextId++);
      this.events.set(event.id, event);
      return event;
    };
    const fate = this.fates.shift() ?? "lands";
    if (fate === "refuse") return json(response, 400, { error: "refused by the fake" });
    if (fate === "hold-then-fail") {
      this.held.push(() => {
        if (!response.destroyed) json(response, 500, { error: "failed in the fake" });
      });
      return;
    }
    if (fate === "hold") {
      this.held.push(() => {
        const landed = land();
        if (!response.destroyed) json(response, 200, landed ?? {});
      });
      return;
    }
    const landed = land();
    if (fate === "lose-the-answer") {
      request.socket.destroy();
      return;
    }
    return json(response, 200, landed ?? {});
  }
}

export const FOUR_BY_TEN_ASK =
  "create 50 minutes workout, 10 min warmup from 90→100 watts, 4x 10 min at 120 watts 10 min at 100 watts";
export const FOUR_BY_TEN = "4 × 10 min at 120 W";
export const AS_WRITTEN = "Your steps add up to 1h 30m, not 50 min. Here it is as written.";

const minutes = (value: number) => ({ value, unit: "minutes" });

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function fourByTen(times = 4, date = today()) {
  return {
    kind: "add-cycling",
    date,
    askedDurationMinutes: 50,
    workout: {
      name: times === 4 ? FOUR_BY_TEN : `${times} × 10 min at 120 W`,
      steps: [
        { type: "ramp", duration: minutes(10), power: { kind: "watts", low: 90, high: 100 } },
        {
          type: "set",
          repeat: times,
          interval: {
            type: "interval",
            duration: minutes(10),
            power: { kind: "watts", value: 120 },
          },
          recovery: {
            type: "recovery",
            duration: minutes(10),
            power: { kind: "watts", value: 100 },
          },
        },
      ],
    },
  };
}

export function preparing(
  preparation: Record<string, unknown>,
  said: string,
  after?: Promise<void>,
): StubReply[] {
  const call = { name: "prepare_workout_changes", arguments: { preparation } };
  return [{ toolCalls: [call], ...(after === undefined ? {} : { after }) }, said];
}

export const complete = (...changes: unknown[]) => ({ kind: "complete", changes });

export function workoutCard(page: Page): Locator {
  return page.locator('[data-coach-card="workout"]');
}

export async function expectOnlyTheFake(calendar: WorkoutCalendarFake): Promise<void> {
  await expect
    .poll(() => calendar.loadedIn)
    .toEqual(expect.arrayContaining(["browser", "utility"]));
}

export async function signInToIntervals(page: Page, calendar: WorkoutCalendarFake): Promise<void> {
  await expectOnlyTheFake(calendar);
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  const signIn = page.getByRole("button", { name: "Sign in with Intervals.icu" });
  if (!(await signIn.isVisible())) {
    await navigation.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Connect Intervals.icu" }).click();
  }
  await writeFile(calendar.authorizeLog, "");
  await signIn.click();
  await approveIntervalsSignIn(calendar.authorizeLog);
  await expect(page.locator('[data-setup-panel="training"]')).toHaveCount(0);
  await expect
    .poll(() => calendar.probes, "the fake answered the account check")
    .toBeGreaterThan(0);
  await navigation.getByRole("button", { name: "Coach", exact: true }).click();
}

export async function syncNow(page: Page, calendar: WorkoutCalendarFake): Promise<void> {
  const lists = /\/activities$/u;
  const chip = page.locator("[data-sync-chip]");
  await expect(chip).not.toHaveAttribute("data-status", /^syncing/u, { timeout: 60_000 });
  const before = calendar.requestsFor(lists);
  await page.locator("button.sync-chip").click();
  await expect
    .poll(() => calendar.requestsFor(lists), "this sync asked for the rides")
    .toBeGreaterThan(before);
  await expect(chip, "this sync ended").toHaveAttribute("data-status", "synced", {
    timeout: 60_000,
  });
}

export type ScriptStep = StubReply | ((body: string) => StubReply);

function pendingSet(body: string): { setId: string; revision: number; ids: string[] } {
  const messages = (JSON.parse(body) as { messages: { role: string; content: unknown }[] })
    .messages;
  const read = messages.filter(({ role }) => role === "tool").at(-1)?.content;
  const text = typeof read === "string" ? read : JSON.stringify(read);
  const setId = /"setId":"([^"]+)"/u.exec(text)?.[1];
  const revision = Number(/"revision":(\d+)/u.exec(text)?.[1]);
  const ids = [...text.matchAll(/"id":"([^"]+)"/gu)].map((match) => match[1] ?? "");
  if (setId === undefined || Number.isNaN(revision)) throw new Error(`no pending set in: ${text}`);
  return { setId, revision, ids };
}

export function revising(change: unknown, said: string, after?: Promise<void>): ScriptStep[] {
  return [
    { toolCalls: [{ name: "get_pending_workout_changes", arguments: {} }] },
    (body) => {
      const { setId, revision, ids } = pendingSet(body);
      const preparation = {
        kind: "revise",
        base: { setId, revision },
        replacements: [{ id: ids[0], change }],
      };
      const call = { name: "prepare_workout_changes", arguments: { preparation } };
      return { toolCalls: [call], ...(after === undefined ? {} : { after }) };
    },
    said,
  ];
}

export function scripted(script: ScriptStep[]): (body: string) => StubReply {
  return (body) => {
    const next = script.shift() ?? "Noted.";
    return typeof next === "function" ? next(body) : next;
  };
}

export function deferred(): { readonly promise: Promise<void>; resolve(): void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve: () => resolve() };
}
