import { TELEGRAM_COMMANDS, type TelegramCommand } from "@enduragent/coach-contract";
import type { Context, MiddlewareFn } from "grammy";
import type { TelegramUsageCapabilities } from "./telegram-host.js";
import type { TelegramUpdateOffsetStore } from "./telegram-update-offsets.js";

const COMMAND_PATTERN = /^\/([A-Za-z0-9_]+)(?:@[A-Za-z0-9_]+)?(?:\s|$)/u;
const NAMED_COMMANDS: ReadonlySet<string> = new Set(
  TELEGRAM_COMMANDS.filter((command) => command !== "other"),
);

export function telegramUsageCommand(text: string): TelegramCommand | undefined {
  if (!text.startsWith("/")) return undefined;
  const name = COMMAND_PATTERN.exec(text)?.[1];
  return name !== undefined && NAMED_COMMANDS.has(name) ? (name as TelegramCommand) : "other";
}

export function countTelegramCommands(
  usage: TelegramUsageCapabilities | undefined,
): MiddlewareFn<Context> {
  return async (ctx, next) => {
    const text = ctx.message?.text;
    const command = text === undefined ? undefined : telegramUsageCommand(text);
    if (command !== undefined) {
      usage?.recorder.record({ name: "telegram_command_used", properties: { command } });
    }
    await next();
  };
}

export function dispatchNewUpdates(
  offsets: Pick<TelegramUpdateOffsetStore, "shouldDispatch">,
  usage: TelegramUsageCapabilities | undefined,
): MiddlewareFn<Context> {
  const countCommand = countTelegramCommands(usage);
  return async (ctx, next) => {
    const updateId = ctx.update?.update_id;
    if (typeof updateId === "number" && !offsets.shouldDispatch(updateId)) return;
    await countCommand(ctx, next);
  };
}
