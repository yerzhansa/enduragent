import type { TranscriptHydrationChange } from "../chat/hydration";

export const CHAT_FOLLOW_LATEST_THRESHOLD = 80;
export const CHAT_AUTO_LOAD_EARLIER_THRESHOLD = 32;

export interface ChatStreamBuffer {
  set(messageId: string, text: string): void;
  append(messageId: string, delta: string): void;
  attach(messageId: string, host: HTMLElement | null): void;
  retain(messageIds: ReadonlySet<string>): void;
  read(messageId: string): string;
  clear(): void;
}

interface StreamEntry {
  text: string;
  node: Text | null;
  host: HTMLElement | null;
}

export function createChatStreamBuffer(): ChatStreamBuffer {
  const entries = new Map<string, StreamEntry>();
  const entry = (messageId: string): StreamEntry => {
    const existing = entries.get(messageId);
    if (existing !== undefined) return existing;
    const created: StreamEntry = { text: "", node: null, host: null };
    entries.set(messageId, created);
    return created;
  };
  const paint = (target: StreamEntry): void => {
    const host = target.host;
    if (host === null) {
      target.node = null;
      return;
    }
    const node = host.ownerDocument.createTextNode(target.text);
    host.replaceChildren(node);
    target.node = node;
  };

  return {
    set(messageId, text) {
      const target = entry(messageId);
      if (target.text === text && (target.host === null) === (target.node === null)) return;
      target.text = text;
      paint(target);
    },
    append(messageId, delta) {
      const target = entry(messageId);
      target.text += delta;
      target.node?.appendData(delta);
    },
    attach(messageId, host) {
      if (host === null) {
        const existing = entries.get(messageId);
        if (existing !== undefined) {
          existing.host = null;
          existing.node = null;
        }
        return;
      }
      const target = entry(messageId);
      target.host = host;
      paint(target);
    },
    retain(messageIds) {
      for (const messageId of entries.keys()) {
        if (!messageIds.has(messageId)) entries.delete(messageId);
      }
    },
    read(messageId) {
      return entries.get(messageId)?.text ?? "";
    },
    clear() {
      entries.clear();
    },
  };
}

export interface ChatScrollApply {
  readonly hydrationChanged: boolean;
  readonly hydrationChange: TranscriptHydrationChange;
  readonly athleteSent?: boolean;
}

export const CHAT_ANCHOR_ROW_SELECTOR = "[data-message-id], [data-conversation-projection]";

export interface ChatScrollAnchor {
  attach(element: HTMLElement | null): void;
  capture(): void;
  apply(input: ChatScrollApply): void;
  reanchor(): void;
}

interface ScrollMetrics {
  readonly scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  readonly row: HTMLElement | null;
  readonly rowTop: number;
}

function hidden(element: HTMLElement): boolean {
  return element.clientHeight === 0 && element.scrollHeight === 0;
}

function nearLatest(metrics: Pick<ScrollMetrics, "scrollTop" | "scrollHeight" | "clientHeight">) {
  return (
    metrics.scrollHeight - metrics.scrollTop - metrics.clientHeight <= CHAT_FOLLOW_LATEST_THRESHOLD
  );
}

export function createChatScrollAnchor(): ChatScrollAnchor {
  let host: HTMLElement | null = null;
  let captured: ScrollMetrics | null = null;
  let reanchorPending = false;
  let following = true;
  let detach: (() => void) | null = null;

  const remember = (): void => {
    if (host !== null && !hidden(host)) following = nearLatest(host);
  };
  const snap = (element: HTMLElement): void => {
    element.scrollTop = element.scrollHeight;
    following = true;
  };

  return {
    attach(element) {
      detach?.();
      detach = null;
      host = element;
      captured = null;
      reanchorPending = element !== null;
      following = true;
      if (element === null) return;
      remember();
      element.addEventListener("scroll", remember);
      const observer =
        typeof ResizeObserver === "undefined"
          ? null
          : new ResizeObserver(() => {
              if (following && !hidden(element)) snap(element);
            });
      for (const box of [element, ...element.children]) observer?.observe(box);
      detach = () => {
        element.removeEventListener("scroll", remember);
        observer?.disconnect();
      };
    },
    capture() {
      if (host === null) {
        captured = null;
        return;
      }
      remember();
      const candidate = host.querySelector(CHAT_ANCHOR_ROW_SELECTOR);
      const row = candidate instanceof HTMLElement ? candidate : null;
      captured = {
        scrollTop: host.scrollTop,
        scrollHeight: host.scrollHeight,
        clientHeight: host.clientHeight,
        row,
        rowTop: row === null ? 0 : row.getBoundingClientRect().top,
      };
    },
    apply(input) {
      const metrics = captured;
      captured = null;
      if (host === null) return;
      if (metrics === null) return;
      if (input.hydrationChanged && input.hydrationChange === "initial") {
        snap(host);
        reanchorPending = hidden(host);
        return;
      }
      if (input.athleteSent === true) following = true;
      if (host.isConnected && hidden(host)) {
        if (following) reanchorPending = true;
        return;
      }
      if (input.athleteSent === true) {
        snap(host);
        return;
      }
      if (
        input.hydrationChanged &&
        (input.hydrationChange === "window" || input.hydrationChange === "append")
      ) {
        remember();
        return;
      }
      if (input.hydrationChanged && input.hydrationChange === "prepend") {
        const row = metrics.row;
        host.scrollTop =
          row !== null && row.isConnected
            ? metrics.scrollTop + (row.getBoundingClientRect().top - metrics.rowTop)
            : metrics.scrollTop + Math.max(0, host.scrollHeight - metrics.scrollHeight);
        remember();
        return;
      }
      if (following) snap(host);
    },
    reanchor() {
      if (host === null || !reanchorPending || host.scrollHeight === 0) return;
      snap(host);
      reanchorPending = false;
    },
  };
}

export const chatStreamBuffer = createChatStreamBuffer();
export const chatScrollAnchor = createChatScrollAnchor();

export function resetChatStream(): void {
  chatStreamBuffer.clear();
  chatScrollAnchor.attach(null);
}
