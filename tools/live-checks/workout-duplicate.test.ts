import { describe, expect, it } from "vitest";
import { checkWorkoutDuplicate } from "./workout-duplicate.js";

const KEY = "made-up-key-for-the-fake";
const ACCOUNT = "i424242";

function fakeIntervals(options: { readonly stopsDuplicates: boolean; readonly deletes?: boolean }) {
  const events = new Map<number, Record<string, unknown>>();
  const requests: string[] = [];
  let nextId = 1;
  let writes = 0;
  let onTheirWay = 0;
  let mostAtOnce = 0;
  let secondIsHere = (): void => undefined;
  const second = new Promise<void>((resolve) => (secondIsHere = resolve));
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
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
          ? [...events.values()].find(({ uid }) => uid === body.uid)
          : undefined;
      const id = same === undefined ? nextId++ : Number(same.id);
      const event = {
        ...body,
        id,
        athlete_id: ACCOUNT,
        icu_training_load: 38,
        workout_doc: { steps: [] },
      };
      events.set(id, event);
      return json(event);
    }
    if (request.method === "DELETE") {
      if (options.deletes !== false) events.delete(Number(url.pathname.split("/").at(-1)));
      return json({});
    }
    return json([...events.values()]);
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
    expect(lines.slice(0, 2).map((line) => JSON.parse(line))).toEqual(
      ["in turn", "at the same moment"].map((round) => ({
        round,
        writes: ["confirmed", "confirmed"],
        events: 1,
        keptUid: true,
        keptExternalId: true,
        filledIn: ["icuTrainingLoad", "workoutDoc"],
        changed: [],
        deleted: true,
      })),
    );
    expect(fake.requests.filter((line) => line.startsWith("POST"))).toHaveLength(4);
    expect(fake.events.size).toBe(0);
    for (const secret of [KEY, ACCOUNT]) expect(text).not.toContain(secret);
  });

  it("the second round has both writes on their way before one is answered", async () => {
    const fake = fakeIntervals({ stopsDuplicates: true });
    expect((await run(fake)).code).toBe(0);
    expect(fake.mostAtOnce()).toBe(2);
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
