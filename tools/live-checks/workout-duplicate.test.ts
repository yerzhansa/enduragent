import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { resetSharedRequestBucketForTests } from "../../packages/core/src/reference/sync/intervals-client-factory.js";
import { ACCOUNT, fakeIntervals } from "./fake-intervals.js";
import { checkWorkoutDuplicate } from "./workout-duplicate.js";

const KEY = "made-up-key-for-the-fake";
const BY_HAND =
  'Look for "Enduragent test workout, safe to delete" on 1998-12-28, and delete it by hand.';

async function run(
  fake: ReturnType<typeof fakeIntervals>,
  args: readonly string[] = ["--write"],
  apiKey: string | undefined = KEY,
  signal = new AbortController().signal,
) {
  const lines: string[] = [];
  const code = await checkWorkoutDuplicate({
    args,
    apiKey,
    today: "1998-03-03",
    print: (line) => lines.push(line),
    fetch: fake.fetch,
    settleMs: 0,
    signal,
  });
  return { code, text: lines.join("\n"), lines };
}

describe("the live duplicate check", () => {
  beforeEach(resetSharedRequestBucketForTests);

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
        staysTheSame: true,
        deleted: true,
        readsAsNotFound: true,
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

  it.each([
    ["a second write is refused", { secondWrite: "refused" }, 0],
    ["a second write has no answer and arrives late", { secondWrite: "late" }, 2],
    ["a test workout stays", { deletes: false }, 3],
  ] as const)("fails and says what to delete by hand when %s", async (_name, options, left) => {
    const fake = fakeIntervals({ stopsDuplicates: false, ...options });
    const { code, lines, text } = await run(fake);
    fake.deliverLate();
    expect(fake.events.size).toBeGreaterThanOrEqual(left);
    expect(code).toBe(1);
    expect(lines.at(-1)).toBe("FAIL");
    expect(text).toContain(BY_HAND);
  });

  it.each([
    ["a deleted workout can still be read", { deletes: "hides" }],
    ["a filled-in field is another one at the second read", { drifts: true }],
  ] as const)("fails when %s", async (_name, options) => {
    const { code, lines } = await run(fakeIntervals({ stopsDuplicates: true, ...options }));
    expect(code).toBe(1);
    expect(lines.at(-1)).toBe("FAIL");
  });

  it.each([1, 3, 5])(
    "an interrupt during write %s starts no other round and still deletes the workout",
    async (at) => {
      const stop = new AbortController();
      const onWrite = (writes: number) => void (writes === at && stop.abort());
      const fake = fakeIntervals({ stopsDuplicates: true, onWrite });
      const { code, lines } = await run(fake, ["--write"], KEY, stop.signal);
      expect(code).toBe(1);
      expect(lines.at(-1)).toBe("FAIL");
      const writes = fake.requests.filter((line) => /^(POST|PUT)/u.test(line));
      expect(writes).toHaveLength(Math.min(at + (at % 2), 5));
      expect(fake.events.size).toBe(0);
    },
  );

  it.skipIf(process.platform === "win32").each(["SIGINT", "SIGTERM", "SIGHUP"] as const)(
    "as a program, deletes the workout after %s, also when its terminal is gone",
    async (signal) => {
      const home = mkdtempSync(join(tmpdir(), "live-check-"));
      const log = join(home, "requests");
      const here = (file: string) => join(import.meta.dirname, file);
      const imports = ["tsx", pathToFileURL(here("fake-intervals-preload.ts")).href];
      const child = spawn(
        process.execPath,
        [...imports.flatMap((each) => ["--import", each]), here("workout-duplicate.ts"), "--write"],
        {
          env: { ...process.env, INTERVALS_API_KEY: KEY, FAKE_INTERVALS_LOG: log },
          stdio: ["ignore", "pipe", "inherit"],
        },
      );
      const ended = new Promise<number | null>((resolve) => child.once("exit", resolve));
      const requests = () => readFileSync(log, { encoding: "utf8", flag: "a+" });
      try {
        await expect.poll(requests, { timeout: 10_000 }).toContain("POST");
        child.stdout.destroy();
        child.kill(signal);
        expect(await ended).toBe(1);
        expect(requests()).toMatch(/DELETE.*\n(?:.*\n)*events left: 0\n$/u);
      } finally {
        child.kill("SIGKILL");
        rmSync(home, { recursive: true });
      }
    },
    20_000,
  );

  it("without --write or without a key it sends nothing", async () => {
    const fake = fakeIntervals({ stopsDuplicates: true });
    expect((await run(fake, [])).code).toBe(0);
    expect((await run(fake, ["--write"], "")).code).toBe(1);
    expect(fake.requests).toEqual([]);
  });
});
