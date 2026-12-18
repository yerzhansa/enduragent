import { join } from "node:path";
import { createFreeCoachCreditsClient } from "@enduragent/core";
import type { FreeCoachPort } from "@enduragent/engine";
import type { DesktopChatPorts } from "../desktop-chat/ports.js";
import { readFreeCoachKey } from "./key-status.js";
import { freeCoachPrices } from "./prices.js";
import { createFreeCoachRecordStore } from "./record.js";
import { createFreeCoachService, type FreeCoachService } from "./service.js";

export function lateFreeCoachPort(service: () => FreeCoachService | undefined): FreeCoachPort {
  return {
    paymentRequired: (request) =>
      service()?.enginePort.paymentRequired(request) ?? Promise.resolve("unavailable"),
    modelFailed: (request) =>
      service()?.enginePort.modelFailed(request) ?? Promise.resolve("unchanged"),
    keyRefused: (refusal) => service()?.enginePort.keyRefused(refusal),
    replyFinished: (reply) => service()?.enginePort.replyFinished(reply),
    blockedHold: () => service()?.enginePort.blockedHold() ?? null,
  };
}

async function readCatalog(origin: string | null) {
  try {
    const client = createFreeCoachCreditsClient(origin === null ? {} : { origin });
    const result = await client.readCatalog();
    return result.ok ? result.answer : null;
  } catch {
    return null;
  }
}

export function openFreeCoach(
  ports: DesktopChatPorts,
  dataDir: string,
  failed: (error: unknown) => void,
): FreeCoachService {
  const configDir = join(dataDir, "config");
  const service = createFreeCoachService({
    access: ports.aiAccess,
    records: createFreeCoachRecordStore(configDir),
    readKey: (request) => readFreeCoachKey(request),
    prices: (model) => freeCoachPrices(configDir, model),
    readCatalog,
    ...(ports.configureRuntime === undefined ? {} : { configureRuntime: ports.configureRuntime }),
    ...(ports.usage === undefined ? {} : { usage: ports.usage }),
    changed: () => {
      ports.signals.changed({ kind: "free-coach" });
      ports.signals.changed({ kind: "rest" });
    },
    now: ports.now,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    failed,
  });
  service.start();
  return service;
}
