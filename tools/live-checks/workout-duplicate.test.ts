import { describe, expect, it } from "vitest";
import { checkWorkoutDuplicate } from "./workout-duplicate.js";

const KEY = "made-up-key-for-the-fake";
const ACCOUNT = "i424242";

function fakeIntervals(options: {
  readonly stopsDuplicates: boolean;
  readonly deletes?: boolean;
  readonly saves?: (event: Record<string, unknown>) => Record<string, unknown>;
}) {
  const events = new Map<number, Record<string, unknown>>();
  const writtenAs = new Map<unknown, number>();
  const requests: string[] = [];
  let nextId = 1;
  let writes = 0;
  let onTheirWay = 0;
  let mostAtOnce = 0;
  let secondIsHere = (): void => undefined;
  const second = new Promise<void>((resolve) => (secondIsHere = resolve));
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  const save = (id: number, body: Record<string, unknown>) => {
    const event = { ...body, id, athlete_id: ACCOUNT, icu_training_load: 38, workout_doc: {} };
    events.set(id, options.saves?.(event) ?? event);
    return events.get(id);
  };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname}${url.search}`);
    if (request.method === "POST") {
      const body = (await request.json()) as Record<string, unknown>;
      writes += 1;
      onTheirWay += 1;
      mostAtOnce = Math.max(mostAtOnce, onTheirWay);
      if (writes === 3) await second;
      if (writes === 4) secondIsHere();
      onTheirWay -= 1;
      const same =
        options.stopsDuplicates && url.searchParams.get("upsertOnUid") === "true"
          ? writtenAs.get(body.uid)
          : undefined;
      const id = same ?? nextId++;
      writtenAs.set(body.uid, id);
      return json(save(id, body));
    }
    if (request.method === "PUT") {
      const id = Number(url.pathname.split("/").at(-1));
      return json(save(id, { ...events.get(id), ...((await request.json()) as object) }));
    }
    if (request.method === "DELETE") {
      if (options.deletes !== false) events.delete(Number(url.pathname.split("/").at(-1)));
      return json({});
    }
    const one = events.get(Number(url.pathname.split("/").at(-1)));
    return json(one ?? [...events.values()]);
  };
  return { events, fetch, requests, mostAtOnce: () => mostAtOnce };
}

async function run(
  fake: ReturnType<typeof fakeIntervals>,
  args: readonly string[] = ["--write"],
  apiKey: string | undefined = KEY,
) {
  const lines: string[] = [];
  const code = await checkWorkoutDuplicate({
    args,
    apiKey,
    today: "1998-03-03",
    print: (line) => lines.push(line),
    fetch: fake.fetch,
    settleMs: 0,
  });
  return { code, text: lines.join("\n"), lines };
}

describe("the live duplicate check", () => {
  it("one event after two writes with one uid passes, says what was filled in, and leaves nothing", async () => {
    const fake = fakeIntervals({ stopsDuplicates: true });
    const { code, lines, text } = await run(fake);
    expect(code).toBe(0);
    expect(lines.slice(0, 3).map((line) => JSON.parse(line))).toEqual(
      ["in turn", "at the same moment", "then changed"].map((round) => ({
        round,
        writes: ["confirmed", "confirmed"],
        events: 1,
        foundByTheApp: true,
        keptUid: true,
        keptExternalId: true,
        filledIn: ["icuTrainingLoad", "workoutDoc"],
        changed: [],
        deleted: true,
      })),
    );
    expect(fake.requests.filter((line) => line.startsWith("POST"))).toHaveLength(5);
    expect(fake.requests.filter((line) => line.startsWith("PUT"))).toHaveLength(1);
    expect(fake.events.size).toBe(0);
    for (const secret of [KEY, ACCOUNT]) expect(text).not.toContain(secret);
  });

  it("the second round has both writes on their way before one is answered", async () => {
    const fake = fakeIntervals({ stopsDuplicates: true });
    expect((await run(fake)).code).toBe(0);
    expect(fake.mostAtOnce()).toBe(2);
  });

  it.each([
    ["the uid is lost", (event: object) => ({ ...event, uid: "another-uid" })],
    ["the external id is lost", (event: object) => ({ ...event, external_id: null })],
    [
      "both are lost",
      (event: object) => ({ ...event, uid: "another-uid", external_id: "another-id" }),
    ],
  ])("fails when %s, and still deletes the workout", async (_name, saves) => {
    const fake = fakeIntervals({ stopsDuplicates: true, saves });
    const { code, lines } = await run(fake);
    expect(code).toBe(1);
    expect(lines.at(-1)).toBe("FAIL");
    expect(fake.events.size).toBe(0);
  });

  it("fails when the app would not find its own change of the steps", async () => {
    const saves = (event: Record<string, unknown>) => ({
      ...event,
      moving_time: Number(event.moving_time) + 1,
    });
    const { code, lines } = await run(fakeIntervals({ stopsDuplicates: true, saves }));
    expect(code).toBe(1);
    const results = lines.slice(0, 3).map((line) => JSON.parse(line));
    expect(results.map(({ foundByTheApp }) => foundByTheApp)).toEqual([true, true, false]);
    expect(results[2]).toMatchObject({ changed: ["movingTime"] });
  });

  it("two events fail, and both are deleted", async () => {
    const fake = fakeIntervals({ stopsDuplicates: false });
    const { code, text } = await run(fake);
    expect(code).toBe(1);
    expect(text).toContain('"events":2');
    expect(fake.events.size).toBe(0);
  });

  it("a test workout that stays is named, so it can be deleted by hand", async () => {
    const { code, text } = await run(fakeIntervals({ stopsDuplicates: true, deletes: false }));
    expect(code).toBe(1);
    expect(text).toContain('Delete "Enduragent test workout, safe to delete" on 1998-12-28');
  });

  it("without --write or without a key it sends nothing", async () => {
    const fake = fakeIntervals({ stopsDuplicates: true });
    expect((await run(fake, [])).code).toBe(0);
    expect((await run(fake, ["--write"], "")).code).toBe(1);
    expect(fake.requests).toEqual([]);
  });
});
