import {
  createConnectionCheck,
  type EngineHostPorts,
  type IntentTranslationPort,
} from "@enduragent/engine";
import { createCoachTextModelWriter } from "@enduragent/engine/coach-text-writer";
import type { RuntimeBundle } from "./runtime-bundle.js";

export function modelWriters(
  backend: Partial<IntentTranslationPort>,
  ports: EngineHostPorts,
  configured: boolean,
): Pick<RuntimeBundle, "intentTranslator" | "coachText" | "connectionCheck"> {
  if (!configured) return {};
  return {
    ...(backend.translateIntent === undefined
      ? {}
      : { intentTranslator: { translateIntent: backend.translateIntent.bind(backend) } }),
    coachText: createCoachTextModelWriter(ports),
    connectionCheck: createConnectionCheck(ports),
  };
}
