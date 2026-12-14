import * as fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import type { SetupPlacement } from "../src/ui/onboarding/SetupCard";
import {
  credentialDrafts,
  registerCredentialDraft,
  releaseCredentialDraft,
} from "../src/state/credential-drafts";
import {
  intervalsPastedKeyRetired,
  intervalsSignInNeedsRenewal,
  syncProblemNeedsSignIn,
} from "../src/state/sync-slice";

const SLOTS = ["openrouter", "intervals-icu", "anthropic"] as const;
const PLACEMENTS: readonly SetupPlacement[] = ["coach", "settings", "reply"];
const CREDENTIAL_STATUSES = ["missing", "configured", "error"] as const;
const RUNTIME_STATUSES = ["active", "retired", "unknown"] as const;

interface FakeInput {
  value: string;
}

interface DraftModel {
  active: Map<string, { slot: string; input: FakeInput }>;
  allInputs: FakeInput[];
}

interface DraftSystem {
  createInput: (secret: string) => FakeInput;
}

function keyOf(slot: string, placement: SetupPlacement): string {
  return `${slot}:${placement}`;
}

class RegisterCmd implements fc.Command<DraftModel, DraftSystem> {
  constructor(
    private readonly slot: string,
    private readonly placement: SetupPlacement,
    private readonly secret: string,
  ) {}
  check(): boolean {
    return true;
  }
  run(m: DraftModel, r: DraftSystem): void {
    const input = r.createInput(this.secret);
    m.allInputs.push(input);
    m.active.set(keyOf(this.slot, this.placement), { slot: this.slot, input });
    registerCredentialDraft(this.slot, this.placement, input as unknown as HTMLInputElement);
  }
  toString(): string {
    return `Register(${this.slot},${this.placement})`;
  }
}

class ReleaseCurrentOrStaleCmd implements fc.Command<DraftModel, DraftSystem> {
  constructor(
    private readonly slot: string,
    private readonly placement: SetupPlacement,
    private readonly stale: boolean,
  ) {}
  check(): boolean {
    return true;
  }
  run(m: DraftModel, r: DraftSystem): void {
    const k = keyOf(this.slot, this.placement);
    if (this.stale) {
      const staleInput = r.createInput("stale-secret");
      releaseCredentialDraft(this.slot, this.placement, staleInput as unknown as HTMLInputElement);
      expect(staleInput.value).toBe("");
      return;
    }
    const existing = m.active.get(k);
    if (existing !== undefined) {
      releaseCredentialDraft(
        this.slot,
        this.placement,
        existing.input as unknown as HTMLInputElement,
      );
      expect(existing.input.value).toBe("");
      m.active.delete(k);
    } else {
      releaseCredentialDraft(this.slot, this.placement, null);
    }
  }
  toString(): string {
    return `Release(${this.slot},${this.placement},stale=${this.stale})`;
  }
}

class HarvestCmd implements fc.Command<DraftModel, DraftSystem> {
  constructor(private readonly filterSlots: readonly string[] | undefined) {}
  check(): boolean {
    return true;
  }
  run(m: DraftModel): void {
    const expected: Array<{ slot: string; value: string }> = [];
    const wanted = this.filterSlots === undefined ? null : new Set(this.filterSlots);
    for (const { slot, input } of m.active.values()) {
      if (wanted !== null && !wanted.has(slot)) continue;
      expected.push({ slot, value: input.value });
    }
    const harvested = credentialDrafts.harvest(this.filterSlots);
    expect(harvested.map((c) => ({ slot: c.dataset.slot, value: c.value }))).toEqual(expected);
    for (const { slot, input } of m.active.values()) {
      if (wanted === null || wanted.has(slot)) {
        expect(input.value).toBe("");
      }
    }
  }
  toString(): string {
    return `Harvest(${this.filterSlots ? this.filterSlots.join(",") : "all"})`;
  }
}

class ClearCmd implements fc.Command<DraftModel, DraftSystem> {
  check(): boolean {
    return true;
  }
  run(m: DraftModel): void {
    credentialDrafts.clear();
    for (const { input } of m.active.values()) {
      expect(input.value).toBe("");
    }
  }
  toString(): string {
    return "Clear";
  }
}

afterEach(() => {
  credentialDrafts.clear();
  for (const slot of SLOTS) {
    for (const placement of PLACEMENTS) {
      releaseCredentialDraft(slot, placement, null);
    }
  }
});

describe("apps/desktop-renderer fast-check properties", () => {
  it("credentialDrafts never retains secrets after harvest/clear/release and resists stale unmount eviction", () => {
    const cmdArb = fc.commands(
      [
        fc
          .tuple(
            fc.constantFrom(...SLOTS),
            fc.constantFrom(...PLACEMENTS),
            fc.string({ minLength: 1, maxLength: 24 }),
          )
          .map(([slot, placement, secret]) => new RegisterCmd(slot, placement, secret)),
        fc
          .tuple(fc.constantFrom(...SLOTS), fc.constantFrom(...PLACEMENTS), fc.boolean())
          .map(([slot, placement, stale]) => new ReleaseCurrentOrStaleCmd(slot, placement, stale)),
        fc
          .option(fc.subarray([...SLOTS], { minLength: 1 }), { nil: undefined })
          .map((slots) => new HarvestCmd(slots)),
        fc.constant(new ClearCmd()),
      ],
      { maxCommands: 25 },
    );

    fc.assert(
      fc.property(cmdArb, (cmds) => {
        for (const slot of SLOTS) {
          for (const placement of PLACEMENTS) {
            releaseCredentialDraft(slot, placement, null);
          }
        }
        const model: DraftModel = { active: new Map(), allInputs: [] };
        const system: DraftSystem = { createInput: (secret) => ({ value: secret }) };
        fc.modelRun(() => ({ model, real: system }), cmds);
      }),
      { numRuns: 200 },
    );
  });

  it("syncProblemNeedsSignIn & renewal predicates preserve sign-in invariants across all state combinations", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom(...CREDENTIAL_STATUSES),
        fc.constantFrom(...RUNTIME_STATUSES),
        fc.constantFrom("sign-in-rejected", "offline", "rate-limited", "server-error"),
        fc.option(fc.constant("2026-12-14T10:00:00Z"), { nil: null }),
        (rejected, checked, credStatus, runtimeStatus, cause, lastGoodSyncAt) => {
          const state = {
            intervalsSignInRejected: rejected,
            intervalsSignInChecked: checked,
            onboarding: {
              wizard: {
                credentialStatus: { "intervals-icu": credStatus },
                credentialRuntimeStatus: { "intervals-icu": runtimeStatus },
              },
            },
          } as unknown as Parameters<typeof syncProblemNeedsSignIn>[0] &
            Parameters<typeof intervalsPastedKeyRetired>[0];

          const needsSignIn = syncProblemNeedsSignIn(state, { cause, lastGoodSyncAt } as Parameters<
            typeof syncProblemNeedsSignIn
          >[1]);
          const needsRenewal = intervalsSignInNeedsRenewal(state);
          const retired = intervalsPastedKeyRetired(state);

          if (rejected && credStatus !== "missing") {
            expect(needsSignIn).toBe(true);
          }
          if (!rejected && checked && credStatus === "configured" && lastGoodSyncAt !== null) {
            expect(needsSignIn).toBe(false);
          }
          expect(needsRenewal).toBe(rejected && credStatus === "configured");
          expect(retired).toBe(credStatus === "configured" && runtimeStatus === "retired");
        },
      ),
      { numRuns: 300 },
    );
  });
});
