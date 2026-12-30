export type AbortableScheduler = (delayMs: number, operation: () => void) => void;

export function createAbortableScheduler(signal: AbortSignal): AbortableScheduler {
  return (delayMs, operation) => {
    if (signal.aborted) return;
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      operation();
    }, delayMs);
    const cancel = (): void => clearTimeout(timer);
    signal.addEventListener("abort", cancel, { once: true });
  };
}
