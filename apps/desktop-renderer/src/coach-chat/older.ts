import type {
  ChatState,
  GetTimelinePageRpcParams,
  GetTimelinePageRpcResult,
} from "@enduragent/coach-contract";
import { withOlder, type ChatSurface } from "./state";

const PAGE = 50;

export interface OlderMessages {
  load(): Promise<void>;
  loadTo(seq: number): Promise<void>;
}

export function createOlderMessages(input: {
  readonly readPage: (request: GetTimelinePageRpcParams) => Promise<GetTimelinePageRpcResult>;
  readonly read: () => ChatState | null;
  readonly show: (change: Partial<Pick<ChatSurface, "state" | "older">>) => void;
}): OlderMessages {
  let loading: Promise<void> | null = null;
  const firstSeq = (): number | undefined => input.read()?.items[0]?.seq;

  const loadPage = async (): Promise<void> => {
    const seq = firstSeq();
    if (seq === undefined || input.read()?.reachedStart !== false) return;
    input.show({ older: "loading" });
    try {
      const page = await input.readPage({ anchor: { kind: "before", seq }, limit: PAGE });
      const state = input.read();
      if (state === null || firstSeq() !== seq) input.show({ older: "idle" });
      else if (page.status !== "page") input.show({ older: "failed" });
      else input.show({ state: withOlder(state, page.items, page.reachedStart), older: "idle" });
    } catch {
      input.show({ older: "failed" });
    }
  };

  const load = (): Promise<void> => {
    loading ??= loadPage().finally(() => (loading = null));
    return loading;
  };

  return {
    load,
    async loadTo(seq) {
      for (let first = firstSeq(); first !== undefined && first > seq;) {
        await load();
        const next = firstSeq();
        if (next === first) return;
        first = next;
      }
    },
  };
}
