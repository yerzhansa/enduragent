import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SYSTEM_PROMPT_CACHE_BOUNDARY } from "../../engine/src/agent/system-prompt.js";
import {
  FIRST_DAY_MS,
  openContinuousCoach,
  StubProvider,
  tempRoot,
  type Clock,
} from "./helpers/continuous-coach.js";
import { planWorkout, seedActivePlan, seedSession } from "./helpers/training-seed.js";

const cleanups: (() => void | Promise<void>)[] = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function block2(system: string | undefined): string {
  const text = system ?? "";
  return text.slice(text.indexOf(SYSTEM_PROMPT_CACHE_BOUNDARY));
}

describe("the desktop coach's training block", () => {
  it("lists the Plan's next 7 days and each ride's load, byte-identical across two turns on one day", async () => {
    const root = tempRoot(cleanups);
    const clock: Clock = { ms: FIRST_DAY_MS };
    const provider = new StubProvider();
    const coach = await openContinuousCoach({
      root,
      storePath: join(root, "store.sqlite"),
      clock,
      provider,
    });
    cleanups.push(() => coach.close());
    await seedActivePlan(coach.store, [
      planWorkout(0, 19_980_301),
      planWorkout(1, 19_980_302),
      planWorkout(2, 19_980_305),
      planWorkout(3, 19_980_308),
      planWorkout(4, 19_980_309),
    ]);
    await seedSession(coach.store, "a".repeat(64), 19_980_228, 55.4);
    await seedSession(coach.store, "b".repeat(64), 19_980_301, null, "running");

    await coach.engine.chat({ chatId: "desktop", message: "How does my week look?" });
    clock.ms += 600_000;
    await coach.engine.chat({ chatId: "desktop", message: "And tomorrow?" });

    const [first, second] = provider.calls("chat").map((call) => block2(call.options.system));
    expect(first).toContain("# Training context (last 14 days, as of 1998-03-02)");
    expect(first).toContain(
      [
        "Completed activities (oldest first):",
        "- 1998-02-28 · cycling · 1h05 · load 55",
        "- 1998-03-01 · running · 1h05",
        "Planned workouts (next 7 days):",
        "- 1998-03-02 · Endurance 1 · 1h00",
        "- 1998-03-05 · Endurance 2 · 1h00",
        "- 1998-03-08 · Endurance 3 · 1h00",
        "Fetch activities,",
      ].join("\n"),
    );
    expect(second).toBe(first);
  });
});
