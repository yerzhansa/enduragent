import type { TranscriptHydrationChange } from "../chat/hydration";
import { renderCoachMarkdown } from "../chat/markdown";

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
  host: HTMLElement | null;
  frame: number | null;
}

const TRAILING_BLOCK_MARKER = /(?:^|\n) {0,3}(?:#{1,6}|[-+*]|\d{1,9}[.)])[ \t]*$/u;

function settledMarkdown(text: string): string {
  const marker = TRAILING_BLOCK_MARKER.exec(text);
  return marker === null ? text : text.slice(0, marker.index);
}

export function createChatStreamBuffer(): ChatStreamBuffer {
  const entries = new Map<string, StreamEntry>();
  const entry = (messageId: string): StreamEntry => {
    const existing = entries.get(messageId);
    if (existing !== undefined) return existing;
    const created: StreamEntry = { text: "", host: null, frame: null };
    entries.set(messageId, created);
    return created;
  };
  const cancel = (target: StreamEntry): void => {
    if (target.frame !== null) cancelAnimationFrame(target.frame);
    target.frame = null;
  };
  const paint = (target: StreamEntry): void => {
    cancel(target);
    if (target.host !== null) renderCoachMarkdown(target.host, settledMarkdown(target.text));
  };
  const schedule = (target: StreamEntry): void => {
    if (target.host === null || target.frame !== null) return;
    target.frame = requestAnimationFrame(() => {
      target.frame = null;
      paint(target);
    });
  };

  return {
    set(messageId, text) {
      const target = entry(messageId);
      if (target.text === text) return;
      target.text = text;
      schedule(target);
    },
    append(messageId, delta) {
      const target = entry(messageId);
      target.text += delta;
      schedule(target);
    },
    attach(messageId, host) {
      if (host === null) {
        const existing = entries.get(messageId);
        if (existing !== undefined) {
          cancel(existing);
          existing.host = null;
        }
        return;
      }
      const target = entry(messageId);
      target.host = host;
      paint(target);
    },
    retain(messageIds) {
      for (const [messageId, target] of entries) {
        if (messageIds.has(messageId)) continue;
        cancel(target);
        entries.delete(messageId);
      }
    },
    read(messageId) {
      return entries.get(messageId)?.text ?? "";
    },
    clear() {
      for (const target of entries.values()) cancel(target);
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
