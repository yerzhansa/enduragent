import { AsyncLocalStorage } from "node:async_hooks";

const byteListeners = new AsyncLocalStorage<() => void>();

export function withProviderByteListener<T>(
  listener: () => void,
  run: () => Promise<T>,
): Promise<T> {
  return byteListeners.run(listener, run);
}

export const livenessFetch: typeof fetch = async (input, init) => {
  const listener = byteListeners.getStore();
  const response = await fetch(input, init);
  if (listener === undefined || response.body === null) return response;
  listener();
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        listener();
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
