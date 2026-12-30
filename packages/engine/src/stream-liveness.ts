import { AsyncLocalStorage } from "node:async_hooks";

export interface ProviderStreamWatch {
  readonly alive: () => void;
  endMark: boolean;
}

const LONGEST_END_MARK = 32;
const END_MARK = /^data:\s*\[DONE\]\s*$/u;

const watches = new AsyncLocalStorage<ProviderStreamWatch>();

export function withProviderStreamWatch<T>(
  watch: ProviderStreamWatch,
  run: () => Promise<T>,
): Promise<T> {
  return watches.run(watch, run);
}

export function providerStreamWatch(): Readonly<ProviderStreamWatch> | undefined {
  return watches.getStore();
}

function endMarkReader(watch: ProviderStreamWatch): (chunk: Uint8Array) => void {
  const decoder = new TextDecoder();
  let line = "";
  return (chunk) => {
    const lines = `${line}${decoder.decode(chunk, { stream: true })}`.split(/\r\n|\n|\r/u);
    line = (lines.at(-1) ?? "").slice(0, LONGEST_END_MARK);
    if (lines.some((text) => END_MARK.test(text))) watch.endMark = true;
  };
}

export const livenessFetch: typeof fetch = async (input, init) => {
  const watch = watches.getStore();
  if (watch !== undefined) watch.endMark = false;
  const response = await fetch(input, init);
  if (watch === undefined || response.body === null) return response;
  watch.alive();
  const readEndMark = endMarkReader(watch);
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        watch.alive();
        readEndMark(chunk);
        controller.enqueue(chunk);
      },
    }),
  );
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
};
