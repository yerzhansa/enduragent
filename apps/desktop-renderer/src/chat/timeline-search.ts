import {
  MAX_TIMELINE_SEARCH_MATCHES,
  timelineSearchTerms,
  type SearchTimelineRpcParams,
  type SearchTimelineRpcResult,
  type TimelineSearchCursor,
  type TimelineSearchMatch,
} from "@enduragent/coach-contract";

export const TIMELINE_SEARCH_DELAY_MS = 200;
const MAX_PAGE_READS = 8;

export type TimelineSearchStatus = "idle" | "searching" | "ready" | "failed";

export interface TimelineSearchView {
  readonly open: boolean;
  readonly query: string;
  readonly terms: readonly string[];
  readonly status: TimelineSearchStatus;
  readonly total: number;
  readonly index: number | null;
  readonly current: TimelineSearchMatch | null;
  readonly focus: number;
}

export interface TimelineSearchPorts {
  readonly search: (request: SearchTimelineRpcParams) => Promise<SearchTimelineRpcResult>;
  readonly reveal: (match: TimelineSearchMatch) => void;
  readonly publish: (view: TimelineSearchView) => void;
  readonly delayMs?: number;
}

export interface TimelineSearchController {
  open(): void;
  close(): void;
  setQuery(query: string): void;
  next(): void;
  previous(): void;
  dispose(): void;
}

const CLOSED: TimelineSearchView = {
  open: false,
  query: "",
  terms: [],
  status: "idle",
  total: 0,
  index: null,
  current: null,
  focus: 0,
};

type Results = Extract<SearchTimelineRpcResult, { status: "results" }>;

export function createTimelineSearchController(
  ports: TimelineSearchPorts,
): TimelineSearchController {
  let view = CLOSED;
  let generation = 0;
  let navigation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let loaded = new Map<number, TimelineSearchMatch>();

  const publish = (next: Partial<TimelineSearchView>): void => {
    view = { ...view, ...next };
    ports.publish(view);
  };
  const cancelTimer = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const remember = (results: Results): void => {
    results.matches.forEach((match, offset) => loaded.set(results.firstIndex + offset, match));
  };

  async function read(
    query: string,
    cursor: TimelineSearchCursor | undefined,
    owner: number,
  ): Promise<Results | null> {
    let result: SearchTimelineRpcResult;
    try {
      result = await ports.search({
        query,
        limit: MAX_TIMELINE_SEARCH_MATCHES,
        ...(cursor === undefined ? {} : { cursor }),
      });
    } catch {
      if (owner === generation) publish({ status: "failed" });
      return null;
    }
    if (owner !== generation) return null;
    if (result.status === "restart-required") {
      void run(query);
      return null;
    }
    remember(result);
    return result;
  }

  function show(index: number): void {
    const current = loaded.get(index) ?? null;
    publish({ index, current });
    if (current !== null) ports.reveal(current);
  }

  async function run(query: string): Promise<void> {
    generation += 1;
    const owner = generation;
    loaded = new Map();
    const results = await read(query, undefined, owner);
    if (results === null) return;
    publish({ status: "ready", total: results.total, index: null, current: null });
    if (results.total > 0) show(results.total - 1);
  }

  function cursorFor(index: number, step: 1 | -1): TimelineSearchCursor | undefined {
    if (index === view.total - 1) return undefined;
    if (index === 0) return { kind: "earliest" };
    const known = [...loaded.keys()].filter((key) => (step === -1 ? key > index : key < index));
    const anchor = loaded.get(step === -1 ? Math.min(...known) : Math.max(...known));
    if (anchor === undefined) return step === -1 ? undefined : { kind: "earliest" };
    return { kind: step === -1 ? "before" : "after", seq: anchor.seq };
  }

  async function move(step: 1 | -1): Promise<void> {
    if (view.status !== "ready" || view.total === 0) return;
    const index = ((view.index ?? view.total - 1) + step + view.total) % view.total;
    navigation += 1;
    const mine = navigation;
    const owner = generation;
    publish({ index, current: loaded.get(index) ?? null });
    for (let reads = 0; !loaded.has(index) && reads < MAX_PAGE_READS; reads += 1) {
      const results = await read(view.query, cursorFor(index, step), owner);
      if (results === null || mine !== navigation || owner !== generation) return;
      if (results.total !== view.total) publish({ total: results.total });
    }
    if (mine === navigation && owner === generation) show(index);
  }

  return {
    open() {
      publish({ open: true, focus: view.focus + 1 });
    },
    close() {
      cancelTimer();
      generation += 1;
      loaded = new Map();
      publish({ ...CLOSED, focus: view.focus });
    },
    setQuery(query) {
      cancelTimer();
      const terms = timelineSearchTerms(query);
      generation += 1;
      loaded = new Map();
      if (terms.length === 0) {
        publish({ query, terms, status: "idle", total: 0, index: null, current: null });
        return;
      }
      publish({ query, terms, status: "searching", total: 0, index: null, current: null });
      timer = setTimeout(() => {
        timer = null;
        void run(query);
      }, ports.delayMs ?? TIMELINE_SEARCH_DELAY_MS);
    },
    next() {
      void move(1);
    },
    previous() {
      void move(-1);
    },
    dispose() {
      cancelTimer();
      generation += 1;
    },
  };
}
