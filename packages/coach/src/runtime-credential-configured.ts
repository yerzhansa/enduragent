import { join } from "node:path";
import { isKeylessProvider, loadStoredProfileSnapshot, type Config } from "@enduragent/core";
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
