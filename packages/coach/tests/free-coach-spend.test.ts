import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { blockRealHosts, closeAll, connectedApp, until } from "./helpers/free-coach-composition.js";

beforeEach(blockRealHosts);
afterEach(closeAll);

describe("Free Coach and the daily spend limit", () => {
  it("counts Free Coach turns, and at the limit messages wait as for other paid lanes", async () => {
    const app = await connectedApp(40);
    try {
      app.openRouter.state.turns.push({ kind: "reply", costUsd: 0.25 });
      await app.send("How should I ride today?");
      await until(app, (state) => {
        expect(state.waiting).toEqual([]);
        expect(state.reply).toBeNull();
      });
      const spent = await app.lifecycle.spendMeter.getSpendSummary();
      expect(spent.knownSpendUsd).toBeCloseTo(0.25, 6);
      await app.lifecycle.spendMeter.setDailySpendCap(0.2, "enforce");
      await app.send("And tomorrow?");
      const held = await until(app, (state) => expect(state.sending.kind).toBe("spend-cap"));
      expect(held.waiting).toHaveLength(1);
      expect(app.openRouter.turnsSent()).toHaveLength(1);
    } finally {
      await app.close();
    }
  }, 30_000);
});
