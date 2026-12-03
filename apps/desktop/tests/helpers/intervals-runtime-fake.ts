import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";
import { INTERVALS_OAUTH_SCOPE } from "../../../../packages/core/src/auth/intervals-oauth.js";
import type { DesktopFixtureScript } from "./desktop-fixture.js";

type CredentialKind = "api-key" | "oauth" | "clear";

export class IntervalsRuntime {
  configured = false;
  readonly configuredWith: CredentialKind[] = [];
  keylessSyncs = 0;

  wrap(base: DesktopFixtureScript): DesktopFixtureScript {
    return {
      ...base,
      onRequest: async (value) => {
        const request = value as { readonly method: string; readonly params: unknown };
        if (request.method === "getRuntimeConfig") {
          const config = JSON.parse((await base.onRequest(value))[0] ?? "null") as {
            readonly intervals: Record<string, unknown>;
          };
          return [
            JSON.stringify({
              ...config,
              intervals: { ...config.intervals, credential_configured: this.configured },
            }),
          ];
        }
        if (request.method === "verify_intervals_credential") {
          return [JSON.stringify({ approval: "a".repeat(64) })];
        }
        if (request.method === "configureRuntime") {
          const params = request.params as {
            readonly llm?: unknown;
            readonly session?: unknown;
            readonly intervals?: { readonly api_key?: string; readonly clear_credential?: true };
          };
          const intervals = params.intervals;
          if (intervals?.clear_credential === true) {
            this.configuredWith.push("clear");
            this.configured = false;
          } else if (intervals?.api_key !== undefined) {
            this.configuredWith.push(
              intervals.api_key.startsWith("intervals-oauth:") ? "oauth" : "api-key",
            );
            this.configured = true;
          }
          return [
            JSON.stringify({
              schemaVersion: 3,
              status: "applied",
              applied: {
                llm: params.llm !== undefined,
                intervals: intervals !== undefined,
                session: params.session !== undefined,
              },
            }),
          ];
        }
        if (request.method === "sync" && !this.configured) {
          this.keylessSyncs += 1;
          const empty = { total: 0, visible: 0, restrictions: [], other: 0 };
          return [
            JSON.stringify({ event: { phase: "started", completed: 0, total: 1 } }),
            JSON.stringify({ event: { phase: "completed", completed: 1, total: 1 } }),
            JSON.stringify({
              schemaVersion: 1,
              backfill: "skipped-no-credential",
              published: false,
              referenceSucceeded: true,
              requests: { store: 0, reference: 0, total: 0 },
              droppedActivities: { overall: empty, recent7Days: empty },
            }),
          ];
        }
        return base.onRequest(value);
      },
    };
  }
}

export async function logLines(path: string): Promise<string[]> {
  return (await readFile(path, "utf8").catch(() => ""))
    .split("\n")
    .filter((line) => line.length > 0);
}

export async function approveIntervalsSignIn(authorizeLog: string): Promise<void> {
  await expect.poll(() => logLines(authorizeLog)).toHaveLength(1);
  const authorize = new URL((await logLines(authorizeLog))[0] ?? "");
  expect(authorize.searchParams.get("scope")).toBe(INTERVALS_OAUTH_SCOPE);
  const callback = new URL(authorize.searchParams.get("redirect_uri") ?? "");
  callback.searchParams.set("code", "acceptance-code");
  callback.searchParams.set("state", authorize.searchParams.get("state") ?? "");
  const reply = await fetch(callback);
  expect(reply.ok, `the sign-in callback answered ${reply.status}`).toBe(true);
}
