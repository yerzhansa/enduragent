import { msg } from "@enduragent/i18n";
import type { Phrasebook } from "@enduragent/i18n/messages";
import { createNpmCoachLanguage } from "../language-preference.js";
import { randomBytes } from "node:crypto";
import { Bot } from "grammy";
import { telegramApiClientOptions } from "./telegram-transport.js";
import type { BinaryConfig } from "../binary.js";
import { isOfficialBinaryBuild, recordSelfHostedPairing } from "../usage-events/binary.js";
import {
  defaultPairingState,
  saveAllowedSenders,
  LockfileContentionError,
  SENDER_ID_RE,
} from "./allowed-senders.js";

export type CaptureStatus =
  | "captured"
  | "declined"
  | "timeout"
  | "skipped"
  | "polling-failed"
  | "getme-failed"
  | "lockfile-contention"
  | "write-failed";

export interface CaptureResult {
  status: CaptureStatus;
  capturedId?: string;
  botUsername?: string;
  reason?: string;
}

export interface ConfirmInfo {
  capturedId: string;
  senderUsername: string | undefined;
  senderFirstName: string | undefined;
  botUsername: string;
  binaryName: string;
}

export interface CaptureOpts {
  phrasebook?: Phrasebook;
  botToken: string;
  binary: BinaryConfig;
  dataDir: string;
  timeoutMs?: number;
  /** Aborting ends the capture window early, reported as "skipped". */
  signal?: AbortSignal;
  confirm: (info: ConfirmInfo) => Promise<boolean>;
  log?: (line: string) => void;
}

/** Ctrl+C ends the capture window early, reported as "skipped", until release() runs. */
export function skipCaptureOnInterrupt(): { readonly signal: AbortSignal; release(): void } {
  const skip = new AbortController();
  const onInterrupt = () => skip.abort();
  process.once("SIGINT", onInterrupt);
  return { signal: skip.signal, release: () => process.removeListener("SIGINT", onInterrupt) };
}

interface CapturedFrom {
  id: number;
  username?: string;
  first_name?: string;
}

export async function captureAndPersistOperator(opts: CaptureOpts): Promise<CaptureResult> {
  const book = opts.phrasebook ?? (await createNpmCoachLanguage(opts.dataDir).phrasebookFor({}));
  const log = opts.log ?? ((s: string) => console.log(s));
  const timeoutMs = opts.timeoutMs ?? 60_000;
  const bot = new Bot(opts.botToken, { client: telegramApiClientOptions(process.env) });

  let me: { is_bot: boolean; username?: string };
  try {
    me = await bot.api.getMe();
  } catch (err) {
    return {
      status: "getme-failed",
      reason: err instanceof Error ? err.message : String(err),
    };
  }
  if (!me.is_bot || !me.username) {
    return {
      status: "getme-failed",
      reason: book.say(msg("telegram.capture.invalidBot", { service: "Telegram" })),
    };
  }
  const botUsername = me.username;
  const pairingCode = randomBytes(3).toString("hex").toUpperCase();

  let capturedFrom: CapturedFrom | undefined;
  let stopping: Promise<void> | undefined;
  // grammY's stop() confirms the update offset with one last getUpdates call, which can fail.
  const stopPolling = () =>
    (stopping ??= (async () => {
      try {
        await bot.stop();
      } catch {}
    })());

  bot.use(async (ctx) => {
    if (ctx.chat?.type !== "private") return;
    if (typeof ctx.from?.id !== "number") return;
    const id = String(ctx.from.id);
    if (!SENDER_ID_RE.test(id)) return;
    if (ctx.message?.text?.trim() !== pairingCode) return;
    capturedFrom = {
      id: ctx.from.id,
      username: ctx.from.username,
      first_name: ctx.from.first_name,
    };
    void stopPolling();
  });

  if (opts.signal?.aborted) return { status: "skipped", botUsername };
  let stopReason: "timeout" | "skipped" | undefined;
  const endCapture = (reason: "timeout" | "skipped") => {
    stopReason ??= reason;
    void stopPolling();
  };
  const timeoutHandle = setTimeout(() => endCapture("timeout"), timeoutMs);
  const onAbort = () => endCapture("skipped");
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  let pollingError: unknown;
  try {
    await bot.start({
      drop_pending_updates: true,
      // Telegram has dropped the pending updates by now, so a code sent from here on is kept.
      onStart: () => {
        log(
          book.say(
            msg("telegram.capture.code", { username: `@${botUsername}`, code: pairingCode }),
          ),
        );
        log(book.say(msg("telegram.capture.sendCode")));
      },
    });
  } catch (error) {
    pollingError = error;
  } finally {
    clearTimeout(timeoutHandle);
    opts.signal?.removeEventListener("abort", onAbort);
  }
  // The main bot may poll the same token next; Telegram answers 409 while this poll is open.
  await stopPolling();

  if (!capturedFrom) {
    if (stopReason !== undefined) return { status: stopReason, botUsername };
    return {
      status: "polling-failed",
      botUsername,
      ...(pollingError === undefined
        ? {}
        : { reason: pollingError instanceof Error ? pollingError.message : String(pollingError) }),
    };
  }

  const capturedId = String(capturedFrom.id);

  const ok = await opts.confirm({
    capturedId,
    senderUsername: capturedFrom.username,
    senderFirstName: capturedFrom.first_name,
    botUsername,
    binaryName: opts.binary.binaryName,
  });
  if (!ok) return { status: "declined", botUsername, capturedId };

  const nowIso = new Date().toISOString();
  try {
    saveAllowedSenders(opts.dataDir, (current) => {
      const base = current ?? defaultPairingState();
      const merged = base.allowFrom.includes(capturedId)
        ? base.allowFrom
        : [...base.allowFrom, capturedId];
      return {
        ...base,
        dmPolicy: "allowlist",
        allowFrom: merged,
        primaryOperator: capturedId,
        addedAt: { ...base.addedAt, [capturedId]: nowIso },
        capturedAt: nowIso,
      };
    });
  } catch (err) {
    if (err instanceof LockfileContentionError) {
      return {
        status: "lockfile-contention",
        botUsername,
        capturedId,
        reason: err.message,
      };
    }
    return {
      status: "write-failed",
      botUsername,
      capturedId,
      reason: err instanceof Error ? err.message : String(err),
    };
  }
  const { getCurrentVersion } = await import("../updater.js");
  await recordSelfHostedPairing({
    binary: opts.binary,
    dataDir: opts.dataDir,
    appVersion: getCurrentVersion(opts.binary.binaryName),
    env: process.env,
    official: isOfficialBinaryBuild(),
    write: (notice) => log(book.say(notice)),
  });
  return { status: "captured", capturedId, botUsername };
}
