import type { ModelMessage, ToolContent } from "ai";

export type CacheBreakpointKey = "anthropic" | "openrouter";

type ProviderOptions = Record<string, Record<string, unknown>>;

export function ephemeral(key: CacheBreakpointKey) {
  return { [key]: { cacheControl: { type: "ephemeral" as const } } };
}

function withoutMarker(
  options: ProviderOptions | undefined,
  key: CacheBreakpointKey,
): ProviderOptions | undefined {
  const own = options?.[key];
  if (own === undefined || !("cacheControl" in own)) return options;
  const { cacheControl: _dropped, ...rest } = own;
  const { [key]: _own, ...others } = options ?? {};
  const kept = Object.keys(rest).length > 0 ? { ...others, [key]: rest } : others;
  return Object.keys(kept).length > 0 ? kept : undefined;
}

function withMarker(
  options: ProviderOptions | undefined,
  key: CacheBreakpointKey,
): ProviderOptions {
  return { ...options, [key]: { ...options?.[key], ...ephemeral(key)[key] } };
}

function setOptions<T extends { providerOptions?: ProviderOptions }>(
  value: T,
  options: ProviderOptions | undefined,
): T {
  if (options === value.providerOptions) return value;
  const { providerOptions: _old, ...rest } = value;
  return (options === undefined ? rest : { ...rest, providerOptions: options }) as T;
}

function unmark(message: ModelMessage, key: CacheBreakpointKey): ModelMessage {
  const cleared = setOptions(message, withoutMarker(message.providerOptions, key));
  if (cleared.role !== "tool") return cleared;
  const content: ToolContent = cleared.content.map((part) =>
    part.type === "tool-result" ? setOptions(part, withoutMarker(part.providerOptions, key)) : part,
  );
  return { ...cleared, content };
}

function mark(message: ModelMessage, key: CacheBreakpointKey): ModelMessage {
  const lastIndex =
    message.role === "tool"
      ? message.content.map((part) => part.type).lastIndexOf("tool-result")
      : -1;
  if (message.role !== "tool" || lastIndex < 0) {
    return setOptions(message, withMarker(message.providerOptions, key));
  }
  const content: ToolContent = message.content.map((part, index) =>
    index === lastIndex && part.type === "tool-result"
      ? setOptions(part, withMarker(part.providerOptions, key))
      : part,
  );
  return { ...message, content };
}

export function markNewestMessage(
  messages: ModelMessage[],
  key: CacheBreakpointKey,
): ModelMessage[] {
  if (messages.length === 0) return messages;
  const lastIndex = messages.length - 1;
  return messages.map((message, index) => {
    const cleared = unmark(message, key);
    return index === lastIndex ? mark(cleared, key) : cleared;
  });
}
