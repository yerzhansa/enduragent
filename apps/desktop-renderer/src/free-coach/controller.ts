import type { BuyCreditsPlacement } from "@enduragent/coach-contract";
import type {
  FreeCoachActions,
  FreeCoachFlowName,
  FreeCoachFlows,
} from "../state/free-coach-slice";
import type { FreeCoachBridge, FreeCoachSignInAnswer } from "./bridge";
import { googleEntry, type FreeCoachWindowView } from "./view";

export interface FreeCoachController {
  readonly actions: FreeCoachActions;
  start(): Promise<void>;
  dispose(): void;
}

type FlowAnswerKey = "signIn" | "signOut" | "delete";

const REOPEN_FAILED: FreeCoachSignInAnswer = { status: "not-finished" };

const AI_CHANGED: ReadonlySet<string> = new Set([
  "granted",
  "rotated",
  "noCredits",
  "signed-out",
  "erased",
]);

export function createFreeCoachController(deps: {
  readonly bridge: FreeCoachBridge;
  readonly read: () => FreeCoachWindowView;
  readonly publish: (flows: FreeCoachFlows) => void;
  readonly openAiChoice: () => void;
  readonly recordBuyCredits: (placement: BuyCreditsPlacement) => void;
  readonly aiChanged?: () => void;
}): FreeCoachController {
  const { bridge } = deps;
  let disposed = false;

  const update = (change: Partial<FreeCoachFlows>): void => {
    if (disposed) return;
    deps.publish({ ...deps.read().flows, ...change });
  };

  const run = <Key extends FlowAnswerKey>(
    name: FreeCoachFlowName,
    key: Key,
    call: () => Promise<NonNullable<FreeCoachFlows[Key]>>,
    failed: NonNullable<FreeCoachFlows[Key]>,
  ): void => {
    update({ running: name, [key]: null });
    void call()
      .catch(() => failed)
      .then((answer) => {
        update({ running: null, [key]: answer });
        if (!disposed && AI_CHANGED.has(answer.status)) deps.aiChanged?.();
      });
  };

  const actions: FreeCoachActions = {
    signIn() {
      const view = deps.read();
      const entry = googleEntry(view);
      if (entry === "disabled") return;
      if (entry === "reopen" || view.flows.running === "sign-in") {
        void bridge.freeCoachSignIn().catch(() => REOPEN_FAILED);
        return;
      }
      if (view.flows.running !== null) return;
      run("sign-in", "signIn", () => bridge.freeCoachSignIn(), { status: "not-finished" });
    },
    reopen() {
      const view = deps.read();
      if (view.erase !== null) {
        if (view.erase.phase !== "google-for-erase") return;
        void (bridge.freeCoachReopen?.() ?? Promise.resolve(false)).catch(() => false);
        return;
      }
      if (view.signIn === null && view.flows.running !== "sign-in") return;
      void bridge.freeCoachSignIn().catch(() => REOPEN_FAILED);
    },
    cancel() {
      void bridge.freeCoachCancel().catch(() => false);
    },
    signOut() {
      if (deps.read().flows.running !== null) return;
      run("sign-out", "signOut", () => bridge.freeCoachSignOut(), {
        status: "refused",
        reason: "not-finished",
      });
    },
    deleteAccount() {
      if (deps.read().flows.running !== null) return;
      run("delete", "delete", () => bridge.freeCoachDelete(), { status: "failed" });
    },
    readCatalog() {
      void bridge.freeCoachReadCatalog().catch(() => false);
    },
    buyCredits(placement) {
      deps.recordBuyCredits(placement);
      update({ buyCredits: placement });
    },
    dismissBuyCredits() {
      update({ buyCredits: null });
    },
    chooseAnotherAi() {
      update({ buyCredits: null });
      deps.openAiChoice();
    },
  };

  return {
    actions,
    async start() {
      const offered = await bridge.freeCoachOffered().catch(() => false);
      update({ offered });
    },
    dispose() {
      disposed = true;
    },
  };
}
