interface ManualTimer {
  readonly delayMs: number;
  readonly run: () => void;
}

export function manualTimers() {
  const pending = new Set<ManualTimer>();
  return {
    later(delayMs: number, run: () => void) {
      const timer = { delayMs, run };
      pending.add(timer);
      return () => {
        pending.delete(timer);
      };
    },
    delays: () => [...pending].map((timer) => timer.delayMs),
    fire() {
      const due = [...pending];
      pending.clear();
      for (const timer of due) timer.run();
    },
  };
}

export type Later = ReturnType<typeof manualTimers>["later"];
