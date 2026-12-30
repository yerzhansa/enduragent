import type { ClaudeCliStatus, CredentialSlotStatus } from "./machine";

export const CLAUDE_CLI_API_KEY_IDENTITY =
  "Using Anthropic API key billing - usage is charged to your API account.";

export function claudeCliIdentityLine(status: ClaudeCliStatus): string | null {
  if (status.state === "ready-api-key") return CLAUDE_CLI_API_KEY_IDENTITY;
  if (status.state !== "ready") return null;
  const email = status.email?.trim() ?? "";
  const plan = status.plan?.trim() ?? "";
  if (plan.length === 0) return email.length === 0 ? "Signed in" : `Signed in as ${email}`;
  return email.length === 0
    ? `Signed in - Claude ${plan} subscription`
    : `Signed in as ${email} - Claude ${plan} subscription`;
}

export function credentialRetryable(status: CredentialSlotStatus): boolean {
  return status.state === "configured" && status.runtimeState === "failed";
}
