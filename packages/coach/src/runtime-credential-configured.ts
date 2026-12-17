import { createHash } from "node:crypto";
import { join } from "node:path";
import { isKeylessProvider, loadStoredProfileSnapshot, type Config } from "@enduragent/core";
import type { AiAccessPort } from "@enduragent/engine";
import { credential } from "./oauth-access-token.js";

export function runtimeCredentialConfigured(configDir: string, config: Config): boolean {
  if (config.llm.provider === "openai-codex") {
    try {
      const snapshot = loadStoredProfileSnapshot(
        join(configDir, "auth-profiles.json"),
        config.llm.authProfile ?? "openai-codex",
      );
      if (snapshot === null) return false;
      credential(snapshot.profile);
      return true;
    } catch {
      return false;
    }
  }
  if (isKeylessProvider(config.llm.provider)) return true;
  return config.llm.apiKey.length > 0;
}

function accessFingerprint(llm: Config["llm"]): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        llm.provider,
        llm.model ?? null,
        llm.baseUrl ?? null,
        llm.authProfile ?? null,
        llm.provider === "enduragent-free" ? null : llm.apiKey,
      ]),
    )
    .digest("hex")
    .slice(0, 32);
}

export interface RuntimeSelection {
  readonly provider: Config["llm"]["provider"];
  readonly model: string | null;
  readonly baseUrl: string | null;
}

export interface RuntimeAiAccess extends AiAccessPort {
  selection(): RuntimeSelection;
  freeCoachKey(): string | null;
}

export function runtimeAiAccess(configDir: string, config: Config): RuntimeAiAccess {
  const configured = (): boolean => runtimeCredentialConfigured(configDir, config);
  const { llm } = config;
  return {
    configured,
    identity: () =>
      configured() ? { provider: llm.provider, access: accessFingerprint(llm) } : null,
    selection: () => ({
      provider: llm.provider,
      model: llm.model ?? null,
      baseUrl: llm.baseUrl ?? null,
    }),
    freeCoachKey: () =>
      llm.provider === "enduragent-free" && llm.apiKey.length > 0 ? llm.apiKey : null,
  };
}
