import { COACH_TEXT_DEADLINE_MS } from "@enduragent/engine/coach-text-writer";

export interface CardNoteWriter {
  readonly available: () => boolean;
  readonly deadlineMs?: number;
  readonly logger?: { warn(event: string): void };
}

export async function writeCardNote(
  writer: CardNoteWriter,
  failedEvent: string,
  write: (signal: AbortSignal) => Promise<string>,
): Promise<string | null> {
  if (!writer.available()) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(null);
    }, writer.deadlineMs ?? COACH_TEXT_DEADLINE_MS);
  });
  try {
    return await Promise.race([write(controller.signal), expired]);
  } catch {
    writer.logger?.warn(failedEvent);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
