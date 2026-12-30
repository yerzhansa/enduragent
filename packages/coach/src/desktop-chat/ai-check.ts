import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import {
  FREE_COACH_PROVIDER,
  type AgentErrorKind,
  type AiCheckView,
  type HeldTurnFailureKind,
} from "@enduragent/coach-contract";
import type { ConnectionCheck, ConnectionCheckResult } from "@enduragent/engine";
import type { RuntimeAiAccess } from "../runtime-credential-configured.js";

type AiCheckStatus = AiCheckView["status"];

export interface AiCheck {
  view(): AiCheckView | null;
  blockedHold(): HeldTurnFailureKind | null;
  run(mode: "at-open" | "if-unchecked" | "again"): Promise<void>;
  replied(): void;
  failed(kind: AgentErrorKind | "stopped"): void;
  close(): void;
}

export interface AiCheckInput {
  readonly access: () => Pick<RuntimeAiAccess, "identity">;
  readonly check: () => ConnectionCheck | undefined;
  readonly changed: () => void;
  readonly file: string;
  readonly failed: (error: unknown) => void;
}

const STATUS_OF_RESULT = {
  works: "works",
  rate_limit: "works",
  auth: "auth",
  reauth: "auth",
  payment_required: "billing",
  model_unavailable: "model",
  network: "unreachable",
  timeout: "unreachable",
  server_error: "unreachable",
  free_data_policy: "not-answering",
  overflow: "not-answering",
  invalid_request: "not-answering",
  unknown: "not-answering",
} as const satisfies Record<ConnectionCheckResult, AiCheckStatus>;

const HELD = {
  auth: "auth",
  billing: "billing",
  model: "model",
} as const satisfies Partial<Record<AiCheckStatus, HeldTurnFailureKind>>;

const ASK_AGAIN_AFTER: ReadonlySet<AgentErrorKind | "stopped"> = new Set([
  "provider-auth",
  "subscription-signed-out",
  "provider-credits",
  "openrouter-credits",
  "model-unavailable",
  "provider-refused",
]);

const MAY_REFUSE_ONLY_REPLIES: ReadonlySet<AgentErrorKind | "stopped"> = new Set([
  "model-unavailable",
  "provider-refused",
]);

interface Asked {
  readonly access: string;
  readonly works: boolean;
  readonly replyRefused: boolean;
}

function readAsked(file: string): Asked | null {
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Partial<Record<keyof Asked, unknown>>;
    if (typeof saved.access !== "string") return null;
    const replyRefused = saved.replyRefused === true;
    return { access: saved.access, works: saved.works === true && !replyRefused, replyRefused };
  } catch {
    return null;
  }
}

export function createAiCheck(input: AiCheckInput): AiCheck {
  let state: { readonly access: string; readonly view: AiCheckView } | null = null;
  let asked = readAsked(input.file);
  let running: AbortController | null = null;

  const identity = () => input.access().identity?.() ?? null;
  const current = () => {
    const route = identity();
    return route !== null && state?.access === route.access ? state.view : null;
  };
  const show = (next: typeof state) => {
    state = next;
    input.changed();
  };
  const replyWasRefused = (access: string) => asked?.access === access && asked.replyRefused;
  const remember = (next: Asked) => {
    if (
      asked?.access === next.access &&
      asked.works === next.works &&
      asked.replyRefused === next.replyRefused
    ) {
      return;
    }
    asked = next;
    try {
      mkdirSync(dirname(input.file), { recursive: true });
      writeFileSync(input.file, `${JSON.stringify(asked)}\n`);
    } catch (error) {
      input.failed(error);
    }
  };
  return {
    view: current,
    blockedHold() {
      const status = current()?.status;
      return status !== undefined && status in HELD ? HELD[status as keyof typeof HELD] : null;
    },
    async run(mode) {
      const route = identity();
      const check = input.check();
      if (route === null || check === undefined || route.provider === FREE_COACH_PROVIDER) {
        running?.abort();
        if (state !== null) show(null);
        return;
      }
      const { access, provider } = route;
      const shown = current()?.status;
      if (shown === "checking") return;
      const known = asked?.access === access ? asked : null;
      if (mode === "at-open" && known === null) return;
      if (mode !== "again") {
        if (shown === "works" && !replyWasRefused(access)) return;
        if (shown === undefined && known?.works === true) {
          show({ access, view: { provider, status: "works" } });
          return;
        }
      }
      remember({ access, works: false, replyRefused: replyWasRefused(access) });
      running?.abort();
      const mine = new AbortController();
      running = mine;
      show({ access, view: { provider, status: "checking" } });
      let result: ConnectionCheckResult;
      try {
        result = await check(mine.signal);
      } catch (error) {
        if (mine.signal.aborted) return;
        input.failed(error);
        result = "unknown";
      }
      if (running !== mine) return;
      running = null;
      const replyRefused = replyWasRefused(access);
      if (result === "works" && !replyRefused) {
        remember({ access, works: true, replyRefused: false });
      }
      const answered = STATUS_OF_RESULT[result];
      const status = answered === "works" && replyRefused ? "refused" : answered;
      show({ access, view: { provider, status } });
    },
    replied() {
      const route = identity();
      if (route === null || route.provider === FREE_COACH_PROVIDER) return;
      remember({ access: route.access, works: true, replyRefused: false });
      if (current()?.status === "works") return;
      running?.abort();
      running = null;
      show({ access: route.access, view: { provider: route.provider, status: "works" } });
    },
    failed(kind) {
      const route = identity();
      if (route === null) return;
      const { access } = route;
      if (!ASK_AGAIN_AFTER.has(kind) && !replyWasRefused(access)) return;
      const replyRefused = MAY_REFUSE_ONLY_REPLIES.has(kind);
      remember({ access, works: false, replyRefused });
      if (!replyRefused && current()?.status === "refused") show(null);
    },
    close() {
      running?.abort();
      running = null;
    },
  };
}
