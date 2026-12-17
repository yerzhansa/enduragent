import type { FreeCoachRead } from "./machine.js";

export const FOCUS_READ_GAP_MS = 60_000;

export interface BalanceReadsInput {
  readonly now: () => number;
  readonly key: () => string | null;
  readonly read: (key: string | null) => Promise<FreeCoachRead>;
  readonly apply: (read: FreeCoachRead, startedAtMs: number, key: string | null) => void;
  readonly failed: (error: unknown) => void;
}

export interface BalanceReads {
  readNow(): void;
  focus(): void;
  settled(): Promise<void>;
}

export function createBalanceReads(input: BalanceReadsInput): BalanceReads {
  let running: Promise<void> | null = null;
  let wanted = false;
  let lastStartedAt: number | null = null;

  const readOnce = async () => {
    const startedAt = input.now();
    lastStartedAt = startedAt;
    const key = input.key();
    let read: FreeCoachRead;
    try {
      read = await input.read(key);
    } catch (error) {
      input.failed(error);
      read = { kind: "failed" };
    }
    input.apply(read, startedAt, key);
  };

  const readNow = () => {
    wanted = true;
    if (running !== null) return;
    running = (async () => {
      while (wanted) {
        wanted = false;
        await readOnce();
      }
    })().finally(() => {
      running = null;
      if (wanted) readNow();
    });
  };

  return {
    readNow,
    focus() {
      if (lastStartedAt !== null && input.now() - lastStartedAt < FOCUS_READ_GAP_MS) return;
      readNow();
    },
    async settled() {
      while (running !== null) await running;
    },
  };
}
