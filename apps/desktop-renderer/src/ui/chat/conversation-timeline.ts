import type { CoachDecisionReadModel, PlanChangeModel } from "@enduragent/coach-contract";
import { mainChatPendingChange } from "../../calendar/life-happened";

export type ConversationProjection =
  | { readonly kind: "plan-creation"; readonly id: string }
  | { readonly kind: "coach-decision"; readonly id: string }
  | { readonly kind: "coach-decision-availability" }
  | { readonly kind: "plan-change-current"; readonly id: string }
  | { readonly kind: "plan-change"; readonly id: string }
  | { readonly kind: "plan-change-receipt"; readonly id: string }
  | { readonly kind: "plan-change-check"; readonly id: string }
  | { readonly kind: "coach-card"; readonly id: string }
  | { readonly kind: "coach-progress" }
  | { readonly kind: "setup" }
  | { readonly kind: "rides-chip" }
  | { readonly kind: "ai-needed" }
  | { readonly kind: "receipt"; readonly id: string };

export interface PendingNavigation {
  readonly key: `plan-creation:${string}` | `plan-change:${string}` | `coach-decision:${string}`;
  readonly kind: "plan-creation" | "plan-change" | "coach-decision";
}

export interface ConversationRow<Value> {
  readonly key: string;
  readonly value: Value;
  readonly occurredAtMs: number | null;
}

export interface ConversationProjectionRow<Value> {
  readonly projection: ConversationProjection;
  readonly value: Value;
  readonly occurredAtMs: number | null;
  readonly pinned?: true;
}

export type OrderedConversationRow<Durable, Projection> =
  | {
      readonly kind: "durable";
      readonly key: string;
      readonly value: Durable;
      readonly occurredAtMs: number | null;
    }
  | {
      readonly kind: "projection";
      readonly key: string;
      readonly projection: ConversationProjection;
      readonly value: Projection;
      readonly occurredAtMs: number | null;
    };

export function conversationProjectionKey(projection: ConversationProjection): string {
  return "id" in projection ? `${projection.kind}:${projection.id}` : projection.kind;
}

export function conversationUlidTime(value: string): number | null {
  if (!/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u.test(value)) return null;
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let result = 0;
  for (const character of value.slice(0, 10)) {
    const digit = alphabet.indexOf(character);
    if (digit === -1) return null;
    result = result * 32 + digit;
  }
  return result;
}

export function orderConversationRows<Durable, Projection>(input: {
  readonly durable: readonly ConversationRow<Durable>[];
  readonly projections: readonly ConversationProjectionRow<Projection>[];
  readonly earlierUnloaded: boolean;
}): readonly OrderedConversationRow<Durable, Projection>[] {
  const present = new Set(input.durable.map((row) => row.key));
  const windowStartMs = input.earlierUnloaded
    ? (input.durable.find((row) => row.occurredAtMs !== null)?.occurredAtMs ?? null)
    : null;
  const fresh = input.projections
    .map((entry) => ({ ...entry, key: conversationProjectionKey(entry.projection) }))
    .filter(
      (entry) =>
        !present.has(entry.key) &&
        (windowStartMs === null ||
          entry.pinned === true ||
          entry.occurredAtMs === null ||
          entry.occurredAtMs >= windowStartMs),
    );
  const timed: { readonly entry: (typeof fresh)[number]; readonly occurredAtMs: number }[] = [];
  const live: (typeof fresh)[number][] = [];
  for (const entry of fresh) {
    if (entry.occurredAtMs === null) live.push(entry);
    else timed.push({ entry, occurredAtMs: entry.occurredAtMs });
  }
  timed.sort((left, right) => left.occurredAtMs - right.occurredAtMs);
  const rows: OrderedConversationRow<Durable, Projection>[] = [];
  const pushProjection = (entry: (typeof fresh)[number]): void => {
    rows.push({
      kind: "projection",
      key: entry.key,
      projection: entry.projection,
      value: entry.value,
      occurredAtMs: entry.occurredAtMs,
    });
  };
  let next = 0;
  let reached = Number.NEGATIVE_INFINITY;
  for (const row of input.durable) {
    if (row.occurredAtMs !== null) reached = Math.max(reached, row.occurredAtMs);
    let pending = timed[next];
    while (pending !== undefined && pending.occurredAtMs < reached) {
      pushProjection(pending.entry);
      next += 1;
      pending = timed[next];
    }
    rows.push({ kind: "durable", key: row.key, value: row.value, occurredAtMs: row.occurredAtMs });
  }
  for (const entry of [...timed.slice(next).map((item) => item.entry), ...live]) {
    pushProjection(entry);
  }
  return rows;
}

export function pendingNavigations(input: {
  readonly planCreation: { readonly creationId: string; readonly hasDraft: boolean } | null;
  readonly planChanges: readonly Pick<PlanChangeModel, "changeId" | "status" | "intent">[];
  readonly decision: Pick<CoachDecisionReadModel, "decisionId" | "status"> | null;
}): readonly PendingNavigation[] {
  const pending: PendingNavigation[] = [];
  if (input.planCreation?.hasDraft === true) {
    pending.push({
      key: `plan-creation:${input.planCreation.creationId}`,
      kind: "plan-creation",
    });
  }
  const planChange = input.planChanges.find(mainChatPendingChange);
  if (planChange !== undefined) {
    pending.push({ key: `plan-change:${planChange.changeId}`, kind: "plan-change" });
  }
  if (input.decision?.status === "unanswered") {
    pending.push({
      key: `coach-decision:${input.decision.decisionId}`,
      kind: "coach-decision",
    });
  }
  return pending;
}

export function sourceActionIsAbove(sourceBottom: number, conversationTop: number): boolean {
  return sourceBottom <= conversationTop;
}

export function compensateScrollTop(
  scrollTop: number,
  previousConversationTop: number,
  conversationTop: number,
): number {
  return Math.max(0, scrollTop + conversationTop - previousConversationTop);
}

export function destinationScrollTop(input: {
  readonly scrollTop: number;
  readonly cardTop: number;
  readonly conversationTop: number;
  readonly inset?: number;
}): number {
  return Math.max(0, input.scrollTop + input.cardTop - input.conversationTop - (input.inset ?? 8));
}
