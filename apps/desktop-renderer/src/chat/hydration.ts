import { msg } from "@enduragent/i18n";
import type {
  ConversationMigrationRpcResult,
  GetTimelinePageRpcParams,
  GetTimelinePageRpcResult,
  TimelineAnchor,
  TimelinePageItem,
  TranscriptPageEntry,
} from "@enduragent/coach-contract";
import type { ChatState, ChatTranscriptMessage } from "../turn-state";
import type { ConversationMigrationView } from "./controller-helpers";

export const TIMELINE_PAGE_LIMIT = 25;
const MAX_NEWER_PAGES = 8;
export const TRANSCRIPT_HYDRATION_FAILURE_COPY = msg("chat.history.failure");

export type TranscriptHydrationStatus = "idle" | "loading" | "ready" | "failed";
export type TranscriptHydrationChange =
  | "none"
  | "initial"
  | "prepend"
  | "append"
  | "newer"
  | "window"
  | "clear";
export type TimelineWindowAnchor = Extract<TimelineAnchor, { readonly kind: "around" | "day" }>;

export interface TranscriptHydrationSnapshot {
  readonly items: readonly TimelinePageItem[];
  readonly entries: readonly TranscriptPageEntry[];
  readonly reachedStart: boolean;
  readonly reachedEnd: boolean;
  readonly status: TranscriptHydrationStatus;
  readonly revision: number;
  readonly change: TranscriptHydrationChange;
}

export type TimelinePageReader = (
  request: GetTimelinePageRpcParams,
) => Promise<GetTimelinePageRpcResult>;

export interface TimelineHydrationControls {
  readonly status: TranscriptHydrationStatus;
  readonly hasEarlier: boolean;
  readonly hasLater: boolean;
  readonly revision: number;
  readonly change: TranscriptHydrationChange;
  readonly items: readonly TimelinePageItem[];
}

export function hydrationControls(
  snapshot: TranscriptHydrationSnapshot,
): TimelineHydrationControls {
  const { status, revision, change, items } = snapshot;
  return {
    status,
    hasEarlier: !snapshot.reachedStart,
    hasLater: !snapshot.reachedEnd,
    revision,
    change,
    items,
  };
}

export function withHydratedMessages(
  state: ChatState,
  snapshot: TranscriptHydrationSnapshot,
): ChatState {
  return snapshot.entries.length === 0
    ? state
    : { ...state, messages: mergeHydratedMessages(state.messages, snapshot.entries) };
}

export function latestHydratedMessageId(
  state: ChatState,
  snapshot: TranscriptHydrationSnapshot,
): string | null {
  return (
    mergeHydratedMessages(state.messages, snapshot.entries)
      .filter((message) => message.role === "athlete" || message.text.length > 0)
      .at(-1)?.id ?? null
  );
}

export interface TranscriptHydrator {
  start(): Promise<void>;
  loadEarlier(): Promise<void>;
  loadLater(): Promise<void>;
  loadWindow(anchor: TimelineWindowAnchor): Promise<void>;
  loadNewer(): Promise<void>;
  retry(): Promise<void>;
  reload(): Promise<void>;
  dispose(): void;
}

interface PageRequest {
  readonly anchor: TimelineAnchor;
  readonly mode: "initial" | "earlier" | "later" | "window" | "newer";
}

const LATEST: PageRequest = { anchor: { kind: "latest" }, mode: "initial" };
const CHANGE_OF_MODE = {
  initial: "initial",
  earlier: "prepend",
  later: "append",
  window: "window",
  newer: "newer",
} as const satisfies Record<PageRequest["mode"], TranscriptHydrationChange>;

const EMPTY_HYDRATION: TranscriptHydrationSnapshot = Object.freeze({
  items: Object.freeze([]),
  entries: Object.freeze([]),
  reachedStart: false,
  reachedEnd: true,
  status: "idle",
  revision: 0,
  change: "none",
});

export async function readEmptyTimeline(): Promise<GetTimelinePageRpcResult> {
  return { schemaVersion: 1, status: "page", items: [], reachedStart: true, reachedEnd: true };
}

export function emptyTranscriptHydration(): TranscriptHydrationSnapshot {
  return EMPTY_HYDRATION;
}

export function transcriptEntries(
  items: readonly TimelinePageItem[],
): readonly TranscriptPageEntry[] {
  return items.flatMap(({ entry }) =>
    entry.kind === "card" || entry.kind === "card-resolved" ? [] : [entry],
  );
}

export function retriedAttempts(
  entries: readonly TimelinePageItem["entry"][],
): ReadonlySet<number> {
  const laterTurns = new Set<string>();
  const retried = new Set<number>();
  for (const [index, entry] of [...entries.entries()].reverse()) {
    if (entry.kind !== "turn") continue;
    if (
      entry.delivery === "retried" ||
      (entry.delivery === "interrupted" && laterTurns.has(entry.turnId))
    ) {
      retried.add(index);
    }
    if (entry.delivery === undefined || /\S/u.test(entry.coachText)) laterTurns.add(entry.turnId);
  }
  return retried;
}

export function savedReplyTurnIds(messages: readonly ChatTranscriptMessage[]): ReadonlySet<string> {
  return new Set(
    messages.flatMap((message) =>
      message.historical !== true &&
      message.role === "coach" &&
      message.turnId !== undefined &&
      /\S/u.test(message.text) &&
      (message.delivery === "complete" || message.stopped === true)
        ? [message.turnId]
        : [],
    ),
  );
}

export function mergeHydratedMessages(
  liveMessages: readonly ChatTranscriptMessage[],
  entries: readonly TranscriptPageEntry[],
): readonly ChatTranscriptMessage[] {
  const liveTurnIds = new Set(
    liveMessages.flatMap((message) => (message.turnId === undefined ? [] : [message.turnId])),
  );
  const liveDecisionIds = new Set(
    liveMessages.flatMap((message) =>
      message.decisionId === undefined ? [] : [message.decisionId],
    ),
  );
  const turnAttempts = new Map<string, number>();
  const retried = retriedAttempts(entries);
  const history = entries.flatMap((entry, index): readonly ChatTranscriptMessage[] => {
    if (entry.kind === "turn") {
      if (liveTurnIds.has(entry.turnId)) return [];
      const attempt = (turnAttempts.get(entry.turnId) ?? 0) + 1;
      turnAttempts.set(entry.turnId, attempt);
      const coach: ChatTranscriptMessage = {
        id:
          attempt === 1
            ? `history:coach:${entry.turnId}`
            : `history:coach:${entry.turnId}:attempt:${attempt}`,
        turnId: entry.turnId,
        role: "coach",
        text: entry.coachText,
        delivery: entry.delivery === "interrupted" ? "interrupted" : "complete",
        historical: true,
        ...(entry.planReference === undefined ? {} : { planReference: entry.planReference }),
        ...(entry.planHandoff === undefined ? {} : { planHandoff: entry.planHandoff }),
      };
      const coachRows = retried.has(index) ? [] : [coach];
      if (attempt > 1) return coachRows;
      return [
        ...(/\S/u.test(entry.athleteText) || (entry.attachments?.length ?? 0) > 0
          ? [
              {
                id: `history:athlete:${entry.turnId}`,
                turnId: entry.turnId,
                role: "athlete" as const,
                text: entry.athleteText,
                delivery: "complete" as const,
                historical: true,
                ...(entry.attachments === undefined ? {} : { attachments: entry.attachments }),
              },
            ]
          : []),
        ...coachRows,
      ];
    }
    if (
      entry.kind === "decision-requested" &&
      !liveDecisionIds.has(entry.decision.decisionId) &&
      /\S/u.test(entry.athleteText)
    ) {
      return [
        {
          id: `history:decision-athlete:${entry.decision.decisionId}`,
          role: "athlete",
          text: entry.athleteText,
          delivery: "complete",
          historical: true,
        },
      ];
    }
    if (
      entry.kind !== "decision-continuation-completed" ||
      liveDecisionIds.has(entry.decisionId) ||
      liveTurnIds.has(entry.turnId) ||
      !/\S/u.test(entry.coachText)
    ) {
      return [];
    }
    return [
      {
        id: `history:decision-coach:${entry.continuationId}`,
        turnId: entry.turnId,
        role: "coach",
        text: entry.coachText,
        delivery: "complete",
        historical: true,
      },
    ];
  });
  return [...history, ...liveMessages];
}

export function createTranscriptHydrator(input: {
  readonly readPage: TimelinePageReader;
  readonly onChange: (snapshot: TranscriptHydrationSnapshot) => void;
}): TranscriptHydrator {
  let snapshot = EMPTY_HYDRATION;
  let disposed = false;
  let generation = 0;
  let task: Promise<void> | undefined;
  let polling = false;
  let failedRequest: PageRequest | undefined;
  let newerReachedEnd = true;

  const publish = (
    next: Omit<TranscriptHydrationSnapshot, "entries" | "revision">,
    advance: boolean,
  ): void => {
    snapshot = {
      ...next,
      entries: next.items === snapshot.items ? snapshot.entries : transcriptEntries(next.items),
      revision: snapshot.revision + (advance ? 1 : 0),
    };
    input.onChange(snapshot);
  };
  const fail = (request: PageRequest): void => {
    failedRequest = request;
    publish({ ...snapshot, status: "failed", change: "none" }, false);
  };
  const applyPage = (
    page: Extract<GetTimelinePageRpcResult, { readonly status: "page" }>,
    mode: PageRequest["mode"],
  ): void => {
    const replace = mode === "initial" || mode === "window";
    const known = new Set(replace ? [] : snapshot.items.map((item) => item.seq));
    const incoming = page.items.filter((item) => {
      if (known.has(item.seq)) return false;
      known.add(item.seq);
      return true;
    });
    if (mode === "newer") {
      newerReachedEnd = page.reachedEnd || incoming.length === 0;
      if (incoming.length === 0) return;
      publish(
        {
          items: [...snapshot.items, ...incoming],
          reachedStart: snapshot.items.length === 0 ? page.reachedStart : snapshot.reachedStart,
          reachedEnd: page.reachedEnd,
          status: "ready",
          change: "newer",
        },
        true,
      );
      return;
    }
    failedRequest = undefined;
    publish(
      {
        items: replace
          ? incoming
          : mode === "later"
            ? [...snapshot.items, ...incoming]
            : [...incoming, ...snapshot.items],
        reachedStart: mode === "later" ? snapshot.reachedStart : page.reachedStart,
        reachedEnd: mode === "earlier" ? snapshot.reachedEnd : page.reachedEnd,
        status: "ready",
        change: CHANGE_OF_MODE[mode],
      },
      true,
    );
  };
  const newerRequest = (): PageRequest | null => {
    if (snapshot.status !== "ready") return null;
    const newest = snapshot.items.at(-1);
    return {
      anchor: newest === undefined ? LATEST.anchor : { kind: "after", seq: newest.seq },
      mode: "newer",
    };
  };
  const load = (request: PageRequest): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (task !== undefined) return task;
    const loadGeneration = generation;
    const quiet = request.mode === "newer";
    if (!quiet) publish({ ...snapshot, status: "loading", change: "none" }, false);
    const current = (): boolean => !disposed && loadGeneration === generation;
    let pending: Promise<void> | undefined;
    const release = (): void => {
      if (task !== pending) return;
      task = undefined;
      polling = false;
    };
    pending = (async () => {
      let failureRequest = request;
      try {
        const page = await input.readPage({ anchor: request.anchor, limit: TIMELINE_PAGE_LIMIT });
        if (!current()) return;
        if (page.status === "page") {
          release();
          applyPage(page, request.mode);
          return;
        }
        publish(
          { items: [], reachedStart: false, reachedEnd: true, status: "loading", change: "clear" },
          true,
        );
        failureRequest = LATEST;
        const newest = await input.readPage({ anchor: LATEST.anchor, limit: TIMELINE_PAGE_LIMIT });
        if (!current()) return;
        release();
        if (newest.status === "restart-required") {
          fail(LATEST);
          return;
        }
        applyPage(newest, "initial");
      } catch {
        release();
        if (current() && !(quiet && failureRequest === request)) fail(failureRequest);
      }
    })();
    task = pending;
    polling = quiet;
    void pending.finally(release);
    return pending;
  };

  return {
    start() {
      if (snapshot.status !== "idle") return task ?? Promise.resolve();
      return load(LATEST);
    },
    async loadEarlier() {
      const startGeneration = generation;
      while (task !== undefined && polling) await task;
      const oldest = snapshot.items[0];
      if (
        generation !== startGeneration ||
        snapshot.status === "failed" ||
        snapshot.reachedStart ||
        oldest === undefined
      ) {
        return;
      }
      return load({ anchor: { kind: "before", seq: oldest.seq }, mode: "earlier" });
    },
    loadLater() {
      const newest = snapshot.items.at(-1);
      if (snapshot.status === "failed" || snapshot.reachedEnd || newest === undefined) {
        return Promise.resolve();
      }
      return load({ anchor: { kind: "after", seq: newest.seq }, mode: "later" });
    },
    loadWindow(anchor) {
      generation += 1;
      task = undefined;
      failedRequest = undefined;
      return load({ anchor, mode: "window" });
    },
    async loadNewer() {
      const startGeneration = generation;
      for (let pages = 0; pages < MAX_NEWER_PAGES; pages += 1) {
        while (task !== undefined) await task;
        if (generation !== startGeneration || (pages === 0 && !snapshot.reachedEnd)) return;
        const request = newerRequest();
        if (request === null || disposed) return;
        newerReachedEnd = true;
        await load(request);
        if (newerReachedEnd) return;
      }
    },
    retry() {
      const request = failedRequest;
      return request === undefined ? Promise.resolve() : load(request);
    },
    reload() {
      generation += 1;
      task = undefined;
      failedRequest = undefined;
      return load(LATEST);
    },
    dispose() {
      disposed = true;
      task = undefined;
      failedRequest = undefined;
    },
  };
}

export interface ConversationMigrationPort {
  readonly read: () => Promise<ConversationMigrationRpcResult>;
  readonly retry: () => Promise<ConversationMigrationRpcResult>;
}

export interface ConversationMigration {
  view(): ConversationMigrationView;
  load(): Promise<void>;
  retry(): Promise<boolean>;
}

export function createConversationMigration(
  port: ConversationMigrationPort | undefined,
  onChange: () => unknown,
): ConversationMigration {
  let view: ConversationMigrationView = "ok";
  let read = false;
  const settle = (next: ConversationMigrationView): void => {
    view = next;
    onChange();
  };
  return {
    view: () => view,
    async load() {
      if (read || port === undefined) return;
      try {
        const result = await port.read();
        read = true;
        settle(result.status === "failed" ? "failed" : "ok");
      } catch {
        read = false;
      }
    },
    async retry() {
      if (view !== "failed" || port === undefined) return false;
      settle("retrying");
      const moved = await port.retry().then(
        (result) => result.status !== "failed",
        () => false,
      );
      settle(moved ? "ok" : "failed");
      return moved;
    },
  };
}
