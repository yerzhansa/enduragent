import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type {
  AgentErrorKind,
  CatalogPricing,
  ChatQueueHold,
  ChatQueueSnapshot,
} from "@enduragent/coach-contract";
import { createChatQueueHolds } from "../src/chat-queue-hold.js";
import type { EngineHostPorts } from "../src/host-ports.js";
import { heldTurnFailureKind } from "../src/turn-failure-kind.js";
import {
  priceResolvedModelUsage,
  resolvedModelCacheReadSavingsUsd,
  type UsageTokenCounts,
} from "../src/usage-cost.js";

const ERROR_KINDS: readonly AgentErrorKind[] = [
  "rate_limit",
  "provider-auth",
  "provider-down",
  "intervals",
  "unknown",
  "detached",
  "openrouter-credits",
  "subscription-signed-out",
  "provider-credits",
  "model-unavailable",
  "openrouter-free-data-policy",
];

interface HoldModelState {
  configured: boolean;
  access: string | null;
  hold: ChatQueueHold | undefined;
  setHoldCount: number;
  retryCount: number;
  releaseCount: number;
}

interface HoldRealSystem {
  setConfigured: (next: boolean) => void;
  setAccess: (next: string | null) => void;
  snapshot: () => ChatQueueSnapshot;
  holds: ReturnType<typeof createChatQueueHolds>;
  counts: { setHold: number; retry: number; release: number };
}

function createHoldSystem(): HoldRealSystem {
  let configured = true;
  let access: string | null = "key-a";
  let hold: ChatQueueHold | undefined;
  const counts = { setHold: 0, retry: 0, release: 0 };

  const makeSnap = (): ChatQueueSnapshot => ({
    schemaVersion: 1,
    revision: 1,
    items: [],
    ...(hold === undefined ? {} : { hold }),
  });

  const chatStore = {
    setChatQueueHold(_chatId: string, nextHold: ChatQueueHold | null): ChatQueueSnapshot {
      counts.setHold += 1;
      hold = nextHold ?? undefined;
      return makeSnap();
    },
    releaseChatQueueClaim(
      _chatId: string,
      _claimId: string,
      nextHold?: ChatQueueHold,
    ): ChatQueueSnapshot {
      counts.release += 1;
      hold = nextHold;
      return makeSnap();
    },
    requireChatQueueRetry(_chatId: string, _claimId: string): ChatQueueSnapshot {
      counts.retry += 1;
      return makeSnap();
    },
  } as unknown as EngineHostPorts["chatStore"];

  const holds = createChatQueueHolds({
    chatStore,
    aiAccess: {
      configured: () => configured,
      identity: () => (access === null ? null : { provider: "openai", access }),
    },
  });

  return {
    setConfigured: (next) => {
      configured = next;
    },
    setAccess: (next) => {
      access = next;
    },
    snapshot: makeSnap,
    holds,
    counts,
  };
}

class SetConfiguredCmd implements fc.Command<HoldModelState, HoldRealSystem> {
  constructor(private readonly next: boolean) {}
  check(): boolean {
    return true;
  }
  run(m: HoldModelState, r: HoldRealSystem): void {
    m.configured = this.next;
    r.setConfigured(this.next);
  }
  toString(): string {
    return `SetConfigured(${this.next})`;
  }
}

class SetAccessCmd implements fc.Command<HoldModelState, HoldRealSystem> {
  constructor(private readonly access: string | null) {}
  check(): boolean {
    return true;
  }
  run(m: HoldModelState, r: HoldRealSystem): void {
    m.access = this.access;
    r.setAccess(this.access);
  }
  toString(): string {
    return `SetAccess(${String(this.access)})`;
  }
}

class ReconcileCmd implements fc.Command<HoldModelState, HoldRealSystem> {
  check(): boolean {
    return true;
  }
  run(m: HoldModelState, r: HoldRealSystem): void {
    const out = r.holds.reconcile("desktop", r.snapshot());
    if (!m.configured) {
      if (m.hold?.kind !== "no-ai") {
        m.setHoldCount += 1;
        m.hold = { kind: "no-ai" };
      }
    } else if (m.hold?.kind === "ai-failed" && m.hold.access !== m.access) {
      m.setHoldCount += 1;
      m.hold = undefined;
    }
    expect(out.hold).toEqual(m.hold);
    expect(r.counts.setHold).toBe(m.setHoldCount);
  }
  toString(): string {
    return "Reconcile";
  }
}

class BeforeClaimCmd implements fc.Command<HoldModelState, HoldRealSystem> {
  constructor(private readonly recheck: boolean) {}
  check(): boolean {
    return true;
  }
  run(m: HoldModelState, r: HoldRealSystem): void {
    const out = r.holds.beforeClaim("desktop", r.snapshot(), this.recheck);
    if (!m.configured) {
      if (m.hold?.kind !== "no-ai") {
        m.setHoldCount += 1;
        m.hold = { kind: "no-ai" };
      }
      expect(out.refusal).toEqual({ kind: "no-ai" });
      expect(out.snapshot.hold).toEqual(m.hold);
      expect(r.counts.setHold).toBe(m.setHoldCount);
      return;
    }
    if (m.hold?.kind === "ai-failed" && m.hold.access !== m.access) {
      m.setHoldCount += 1;
      m.hold = undefined;
    }
    if (m.hold?.kind === "no-ai" || (this.recheck && m.hold !== undefined)) {
      m.setHoldCount += 1;
      m.hold = undefined;
      expect(out.refusal).toBeUndefined();
      expect(out.snapshot.hold).toBeUndefined();
      expect(r.counts.setHold).toBe(m.setHoldCount);
      return;
    }
    if (m.hold?.kind === "ai-failed") {
      expect(out.refusal).toEqual({ kind: "ai-failed" });
      expect(out.snapshot.hold).toEqual(m.hold);
      expect(r.counts.setHold).toBe(m.setHoldCount);
      return;
    }
    expect(out.refusal).toBeUndefined();
    expect(out.snapshot.hold).toBeUndefined();
    expect(r.counts.setHold).toBe(m.setHoldCount);
  }
  toString(): string {
    return `BeforeClaim(recheck=${this.recheck})`;
  }
}

class FailCmd implements fc.Command<HoldModelState, HoldRealSystem> {
  constructor(
    private readonly accepted: boolean,
    private readonly kind: AgentErrorKind,
  ) {}
  check(): boolean {
    return true;
  }
  run(m: HoldModelState, r: HoldRealSystem): void {
    const hold = r.holds.refusal({
      interrupted: false,
      accepted: this.accepted,
      failedKind: this.kind,
    });
    const out = r.holds.fail("desktop", "claim-1", hold);
    const heldKind = this.accepted ? null : heldTurnFailureKind(this.kind);
    if (heldKind !== null && m.access !== null) {
      m.releaseCount += 1;
      m.hold = {
        kind: "ai-failed",
        errorKind: heldKind,
        provider: "openai",
        access: m.access,
      };
    } else {
      m.retryCount += 1;
    }
    expect(out.hold).toEqual(m.hold);
    expect(r.counts.release).toBe(m.releaseCount);
    expect(r.counts.retry).toBe(m.retryCount);
  }
  toString(): string {
    return `Fail(accepted=${this.accepted},kind=${this.kind})`;
  }
}

describe("packages/engine fast-check properties", () => {
  it("createChatQueueHolds obeys all hold/release/identity/recheck state-machine invariants", () => {
    const commandsArb = fc.commands(
      [
        fc.boolean().map((b) => new SetConfiguredCmd(b)),
        fc.constantFrom("key-a", "key-b", null).map((a) => new SetAccessCmd(a)),
        fc.constant(new ReconcileCmd()),
        fc.boolean().map((recheck) => new BeforeClaimCmd(recheck)),
        fc
          .tuple(fc.boolean(), fc.constantFrom(...ERROR_KINDS))
          .map(([accepted, kind]) => new FailCmd(accepted, kind)),
      ],
      { maxCommands: 25 },
    );

    fc.assert(
      fc.property(commandsArb, (cmds) => {
        const model: HoldModelState = {
          configured: true,
          access: "key-a",
          hold: undefined,
          setHoldCount: 0,
          retryCount: 0,
          releaseCount: 0,
        };
        fc.modelRun(() => ({ model, real: createHoldSystem() }), cmds);
      }),
      { numRuns: 300 },
    );
  });

  it("priceResolvedModelUsage & cache savings are finite, non-negative, additive, and monotone", () => {
    const knownPricingArb: fc.Arbitrary<CatalogPricing> = fc
      .record({
        inputUsdPerMillion: fc.double({ min: 0, max: 100, noNaN: true, noDefaultInfinity: true }),
        outputUsdPerMillion: fc.double({ min: 0, max: 200, noNaN: true, noDefaultInfinity: true }),
        cacheReadUsdPerMillion: fc.double({
          min: 0,
          max: 100,
          noNaN: true,
          noDefaultInfinity: true,
        }),
        cacheWriteUsdPerMillion: fc.double({
          min: 0,
          max: 150,
          noNaN: true,
          noDefaultInfinity: true,
        }),
      })
      .map((rates) => ({ kind: "token-rates" as const, ...rates }));

    const tokensArb: fc.Arbitrary<UsageTokenCounts> = fc.record({
      inputTokens: fc.integer({ min: 0, max: 2_000_000 }),
      outputTokens: fc.integer({ min: 0, max: 2_000_000 }),
      cacheReadTokens: fc.integer({ min: 0, max: 2_000_000 }),
      cacheWriteTokens: fc.integer({ min: 0, max: 2_000_000 }),
    });

    fc.assert(
      fc.property(
        knownPricingArb,
        tokensArb,
        fc.integer({ min: 0, max: 100_000 }),
        (pricing, usage, extraOutput) => {
          const cost = priceResolvedModelUsage(pricing, usage);
          expect(cost).toBeDefined();
          if (cost === undefined) return;
          expect(cost.input).toBeGreaterThanOrEqual(0);
          expect(cost.output).toBeGreaterThanOrEqual(0);
          expect(cost.cacheRead).toBeGreaterThanOrEqual(0);
          expect(cost.cacheWrite).toBeGreaterThanOrEqual(0);
          expect(cost.total).toBeCloseTo(
            cost.input + cost.output + cost.cacheRead + cost.cacheWrite,
            10,
          );

          const higherCost = priceResolvedModelUsage(pricing, {
            ...usage,
            outputTokens: usage.outputTokens + extraOutput,
          });
          expect(higherCost?.total).toBeGreaterThanOrEqual(cost.total);

          const savings = resolvedModelCacheReadSavingsUsd(pricing, usage.cacheReadTokens);
          expect(savings).toBeDefined();
          expect(savings).toBeGreaterThanOrEqual(0);
        },
      ),
      { numRuns: 300 },
    );

    fc.assert(
      fc.property(
        knownPricingArb,
        fc.oneof(fc.integer({ min: -1000, max: -1 }), fc.constant(Number.NaN), fc.constant(1.5)),
        (pricing, badCount) => {
          expect(
            priceResolvedModelUsage(pricing, {
              inputTokens: badCount,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            }),
          ).toBeUndefined();
          expect(resolvedModelCacheReadSavingsUsd(pricing, badCount)).toBeUndefined();
          expect(
            priceResolvedModelUsage(
              { kind: "unknown" },
              { inputTokens: 10, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 },
            ),
          ).toBeUndefined();
        },
      ),
      { numRuns: 100 },
    );
  });
});
