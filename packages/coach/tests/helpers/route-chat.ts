import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { vi } from "vitest";
import type { ChatState } from "@enduragent/coach-contract";
import { liveChat } from "./live-chat.js";
import { checkAnswer, ROUTES, type Route } from "./reply-streams.js";

const BACKOFF_MS = { shortest: 100, longest: 6_000 };

const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
const SIGN_IN_TOKEN = `${encoded({ alg: "none", typ: "JWT" })}.${encoded({
  "https://api.openai.com/auth": { chatgpt_account_id: "synthetic-account" },
})}.signature`;

function llmOf(route: Route) {
  const usesSignIn = route === "openai-codex";
  return {
    provider: route,
    model: ROUTES[route].model,
    apiKey: usesSignIn ? "" : "synthetic-key",
    ...(usesSignIn ? { authProfile: "openai-codex" } : {}),
    ...(route === "enduragent-free" ? { baseUrl: "https://free-coach.invalid/v1" } : {}),
  };
}

function asksForAStream(url: string, body: string): boolean {
  if (url.includes(":streamGenerateContent")) return true;
  return body !== "" && (JSON.parse(body) as { readonly stream?: boolean }).stream === true;
}

function skipBackoffs(): void {
  const { setTimeout: wait } = globalThis;
  const skipping = (work: () => void, ms = 0, ...rest: unknown[]) =>
    wait(work, ms >= BACKOFF_MS.shortest && ms <= BACKOFF_MS.longest ? 1 : ms, ...rest);
  vi.stubGlobal("setTimeout", Object.assign(skipping, wait));
}

export const repliesOf = ({ items }: Pick<ChatState, "items">) =>
  items.flatMap(({ entry }) =>
    entry.kind === "turn"
      ? [{ athlete: entry.athleteText, coach: entry.coachText, delivery: entry.delivery }]
      : [],
  );

export async function chatOnRoute(
  route: Route,
  answer: (request: number, signal: AbortSignal) => Response,
  answersWithoutAStream = "OK",
) {
  const requests: string[] = [];
  const requestsWithoutAStream: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const body = typeof init?.body === "string" ? init.body : "";
    if (!asksForAStream(url, body)) {
      requestsWithoutAStream.push(body);
      return checkAnswer(route, answersWithoutAStream);
    }
    requests.push(body);
    return answer(requests.length, init?.signal ?? new AbortController().signal);
  });
  skipBackoffs();
  const live = await liveChat("plan-check", {
    llm: llmOf(route),
    sendsRealRequests: true,
    prepare: ({ configDir }) => {
      const profile = {
        type: "oauth",
        access: SIGN_IN_TOKEN,
        refresh: "synthetic-refresh",
        expires: Date.now() + 3_600_000,
        accountId: "synthetic-account",
      };
      const file = join(configDir, "auth-profiles.json");
      writeFileSync(file, JSON.stringify({ "openai-codex": profile }), { mode: 0o600 });
    },
  });
  const memory = (isWanted: (name: string) => boolean): string => {
    const folder = join(live.home.root, "memory");
    if (!existsSync(folder)) return "";
    return readdirSync(folder)
      .filter(isWanted)
      .map((name) => readFileSync(join(folder, name), "utf8"))
      .join("\n");
  };
  return {
    live,
    requests,
    requestsWithoutAStream,
    notes: () => memory((name) => /^\d{4}-\d{2}-\d{2}\.md$/u.test(name)),
    ledger: () => memory((name) => name === "events.jsonl"),
    restart: () => live.restart(llmOf(route)),
    async close() {
      await live.close();
      vi.unstubAllGlobals();
    },
  };
}

export type RouteChat = Awaited<ReturnType<typeof chatOnRoute>>;
