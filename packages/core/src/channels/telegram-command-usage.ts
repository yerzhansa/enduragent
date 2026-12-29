import type { Context, MiddlewareFn } from "grammy";
import type { TelegramUsageCapabilities } from "./telegram-host.js";
import type { TelegramUpdateOffsetStore } from "./telegram-update-offsets.js";

export function dispatchNewUpdates(
  offsets: Pick<TelegramUpdateOffsetStore, "shouldDispatch">,
  _usage: TelegramUsageCapabilities | undefined,
): MiddlewareFn<Context> {
  return async (ctx, next) => {
    const updateId = ctx.update?.update_id;
    if (typeof updateId === "number" && !offsets.shouldDispatch(updateId)) return;
    await next();
  };
}
