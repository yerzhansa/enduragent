import { msg } from "@enduragent/i18n";
import type {
  GetTimelinePageRpcParams,
  GetTimelinePageRpcResult,
  TimelineAnchor,
  TimelinePageItem,
  TranscriptPageEntry,
} from "@enduragent/coach-contract";
import type { ChatTranscriptMessage } from "../turn-state";

export const TIMELINE_PAGE_LIMIT = 25;
const MAX_NEWER_PAGES = 8;
export const TRANSCRIPT_HYDRATION_FAILURE_COPY = msg("chat.history.failure");

export type TranscriptHydrationStatus = "idle" | "loading" | "ready" | "failed";
export type TranscriptHydrationChange = "none" | "initial" | "prepend" | "append" | "clear";

export interface TranscriptHydrationSnapshot {
  readonly items: readonly TimelinePageItem[];
  readonly entries: readonly TranscriptPageEntry[];
  readonly reachedStart: boolean;
  readonly status: TranscriptHydrationStatus;
  readonly revision: number;
  readonly change: TranscriptHydrationChange;
}

export interface TranscriptHydrator {
  start(): Promise<void>;
  loadEarlier(): Promise<void>;
  loadNewer(): Promise<void>;
  retry(): Promise<void>;
  reload(): Promise<void>;
  dispose(): void;
}

interface PageRequest {
  readonly anchor: TimelineAnchor;
  readonly mode: "initial" | "earlier" | "newer";
}

const LATEST: PageRequest = { anchor: { kind: "latest" }, mode: "initial" };

const EMPTY_HYDRATION: TranscriptHydrationSnapshot = Object.freeze({
  items: Object.freeze([]),
  entries: Object.freeze([]),
  reachedStart: false,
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
  const history = entries.flatMap((entry): readonly ChatTranscriptMessage[] => {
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
        delivery: entry.delivery ?? "complete",
        historical: true,
        ...(entry.planReference === undefined ? {} : { planReference: entry.planReference }),
        ...(entry.planHandoff === undefined ? {} : { planHandoff: entry.planHandoff }),
      };
      if (attempt > 1) return [coach];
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
        coach,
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
  readonly readPage: (request: GetTimelinePageRpcParams) => Promise<GetTimelinePageRpcResult>;
  readonly onChange: (snapshot: TranscriptHydrationSnapshot) => void;
}): TranscriptHydrator {
  let snapshot = EMPTY_HYDRATION;
  let disposed = false;
  let generation = 0;
  let task: Promise<void> | undefined;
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
    const known = new Set(mode === "initial" ? [] : snapshot.items.map((item) => item.seq));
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
          status: "ready",
          change: "append",
        },
        true,
      );
      return;
    }
    failedRequest = undefined;
    publish(
      {
        items: mode === "initial" ? incoming : [...incoming, ...snapshot.items],
        reachedStart: page.reachedStart,
        status: "ready",
        change: mode === "initial" ? "initial" : "prepend",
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
    const pending = (async () => {
      let failureRequest = request;
      try {
        const page = await input.readPage({ anchor: request.anchor, limit: TIMELINE_PAGE_LIMIT });
        if (!current()) return;
        if (page.status === "page") {
          applyPage(page, request.mode);
          return;
        }
        publish({ items: [], reachedStart: false, status: "loading", change: "clear" }, true);
        failureRequest = LATEST;
        const newest = await input.readPage({ anchor: LATEST.anchor, limit: TIMELINE_PAGE_LIMIT });
        if (!current()) return;
        if (newest.status === "restart-required") {
          fail(LATEST);
          return;
        }
        applyPage(newest, "initial");
      } catch {
        if (current() && !(quiet && failureRequest === request)) fail(failureRequest);
      }
    })();
    task = pending;
    void pending.finally(() => {
      if (task === pending) task = undefined;
    });
    return pending;
  };

  return {
    start() {
      if (snapshot.status !== "idle") return task ?? Promise.resolve();
      return load(LATEST);
    },
    loadEarlier() {
      const oldest = snapshot.items[0];
      if (snapshot.status === "failed" || snapshot.reachedStart || oldest === undefined) {
        return Promise.resolve();
      }
      return load({ anchor: { kind: "before", seq: oldest.seq }, mode: "earlier" });
    },
    async loadNewer() {
      for (let pages = 0; pages < MAX_NEWER_PAGES; pages += 1) {
        while (task !== undefined) await task;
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
