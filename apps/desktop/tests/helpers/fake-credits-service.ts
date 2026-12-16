import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { FreeCoachCatalogAnswer, FreeCoachCreditsErrorCode } from "@enduragent/coach-contract";
import { FREE_COACH_CREDITS_ERROR_STATUS } from "@enduragent/coach-contract";

/** A made-up ratio, so no fixture repeats the service's real one. */
export const TEST_CREDITS_PER_USD = 7;
export const TEST_STARTER_CREDITS = 13;
export const FREE_MODEL_A = "synthetic/free-coach-model-a";
export const FREE_MODEL_B = "synthetic/free-coach-model-b";
export const FREE_MODEL_C = "synthetic/free-coach-model-c";

export function usdFor(credits: number): number {
  return credits / TEST_CREDITS_PER_USD;
}

/** One Google account on the fake service. Both fakes read it, so a moved key stops working. */
export class FakeFreeCoachAccount {
  balanceUsd = 0;
  key: string | null = null;
  started = false;
  erased = false;
  private minted = 0;

  setCredits(credits: number): void {
    this.balanceUsd = usdFor(credits);
  }

  mintKey(): string {
    this.minted += 1;
    this.key = `sk-or-v1-${String(this.minted).padStart(64, "0")}`;
    return this.key;
  }

  live(key: string | undefined): boolean {
    return key !== undefined && key === this.key;
  }
}

export interface CreditsRequest {
  readonly method: string;
  readonly path: string;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}

export type CreditsAnswer =
  | { readonly kind: "error"; readonly code: FreeCoachCreditsErrorCode }
  | { readonly kind: "offline" }
  | { readonly kind: "no-credits" }
  /** The service moved the key, then the answer was lost (CL-008). */
  | { readonly kind: "moved-then-error"; readonly code: FreeCoachCreditsErrorCode }
  | { readonly kind: "hold"; readonly until: Promise<void> };

export interface FakeCreditsService {
  readonly origin: string;
  readonly account: FakeFreeCoachAccount;
  readonly requests: CreditsRequest[];
  readonly grants: CreditsAnswer[];
  readonly erases: CreditsAnswer[];
  readonly catalogs: (CreditsAnswer | Partial<FreeCoachCatalogAnswer>)[];
  catalog: FreeCoachCatalogAnswer;
  paths(): string[];
  close(): Promise<void>;
}

async function bodyOf(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts).toString("utf8");
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function scripted(answer: CreditsAnswer | undefined, response: ServerResponse): boolean {
  if (answer === undefined) return false;
  if (answer.kind === "offline") {
    response.socket?.destroy();
    return true;
  }
  if (answer.kind === "error") {
    json(response, FREE_COACH_CREDITS_ERROR_STATUS[answer.code], { error: answer.code });
    return true;
  }
  return false;
}

/** The Credits service on loopback: catalog, Google grant and erase, with every request kept. */
export async function startFakeCreditsService(
  account = new FakeFreeCoachAccount(),
): Promise<FakeCreditsService> {
  const requests: CreditsRequest[] = [];
  const grants: CreditsAnswer[] = [];
  const erases: CreditsAnswer[] = [];
  const catalogs: (CreditsAnswer | Partial<FreeCoachCatalogAnswer>)[] = [];
  const service = {
    catalog: {
      model: FREE_MODEL_A,
      creditsPerUsd: TEST_CREDITS_PER_USD,
      starterCredits: TEST_STARTER_CREDITS,
      freeGrants: "open",
    } as FreeCoachCatalogAnswer,
  };

  const grant = async (response: ServerResponse): Promise<void> => {
    let answer = grants.shift();
    if (answer?.kind === "hold") {
      await answer.until;
      answer = grants.shift();
    }
    if (answer?.kind === "moved-then-error") {
      account.mintKey();
      json(response, FREE_COACH_CREDITS_ERROR_STATUS[answer.code], { error: answer.code });
      return;
    }
    if (scripted(answer, response)) return;
    const model = service.catalog.model;
    if (answer?.kind === "no-credits" || account.erased) {
      json(response, 200, { status: "noCredits", model, remainingCredits: 0 });
      return;
    }
    const status = account.started ? "rotated" : "granted";
    if (!account.started) {
      account.started = true;
      if (account.balanceUsd === 0) account.setCredits(TEST_STARTER_CREDITS);
    }
    const remainingCredits = Math.floor(
      Math.round(account.balanceUsd * TEST_CREDITS_PER_USD * 1e6) / 1e6,
    );
    json(response, 200, {
      status,
      key: account.mintKey(),
      model,
      creditsPerUsd: TEST_CREDITS_PER_USD,
      remainingCredits,
    });
  };

  const erase = async (raw: string, response: ServerResponse): Promise<void> => {
    let answer = erases.shift();
    if (answer?.kind === "hold") {
      await answer.until;
      answer = erases.shift();
    }
    if (scripted(answer, response)) return;
    const body = JSON.parse(raw) as { key?: string; code?: string };
    if (body.key !== undefined && !account.live(body.key)) {
      json(response, 401, { error: "unauthorized" });
      return;
    }
    account.erased = true;
    account.key = null;
    account.balanceUsd = 0;
    json(response, 200, { status: "erased" });
  };

  const readCatalog = async (response: ServerResponse): Promise<void> => {
    const next = catalogs.shift();
    if (next !== undefined && "kind" in next) {
      if (next.kind === "hold") await next.until;
      else if (scripted(next, response)) return;
    } else if (next !== undefined) {
      service.catalog = { ...service.catalog, ...next };
    }
    json(response, 200, service.catalog);
  };

  const server: Server = createServer((request, response) => {
    void (async () => {
      const body = await bodyOf(request);
      const path = request.url ?? "/";
      requests.push({ method: request.method ?? "GET", path, headers: request.headers, body });
      if (request.method === "GET" && path === "/desktop/catalog") return readCatalog(response);
      if (request.method === "POST" && path === "/desktop/google-grant") return grant(response);
      if (request.method === "POST" && path === "/desktop/erase") return erase(body, response);
      json(response, 404, { error: "invalid_request" });
    })();
  });
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    account,
    requests,
    grants,
    erases,
    catalogs,
    get catalog() {
      return service.catalog;
    },
    set catalog(value) {
      service.catalog = value;
    },
    paths: () => requests.map(({ method, path }) => `${method} ${path}`),
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((closed) => server.close(() => closed()));
    },
  };
}
