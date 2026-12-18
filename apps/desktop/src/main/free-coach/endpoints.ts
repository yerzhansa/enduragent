import { isAbsolute } from "node:path";
import { isLoopbackCreditsOrigin, type FreeCoachCreditsOrigin } from "@enduragent/coach-contract";
import { FREE_COACH_CREDITS_ORIGIN, GOOGLE_DESKTOP_CLIENT_ID } from "@enduragent/core";
import type { App } from "electron";

const CLIENT_ID_PATTERN = /^[A-Za-z0-9._-]{1,256}$/u;

export interface FreeCoachEndpoints {
  readonly googleClientId: string | null;
  readonly creditsOrigin: string;
  readonly catalogCreditsOrigin: FreeCoachCreditsOrigin;
  readonly openRouterBaseUrl: string | null;
  readonly authorizeLog: string | null;
}

export interface FreeCoachEndpointInput {
  readonly app: Pick<App, "isPackaged">;
  readonly hidden: boolean;
  readonly environment: Readonly<Record<string, string | undefined>>;
  readonly clientId?: string | null;
}

function loopbackBaseUrl(value: string | undefined): string | null {
  if (value === undefined || !URL.canParse(value)) return null;
  const url = new URL(value);
  const plain =
    url.protocol === "http:" &&
    url.hostname === "127.0.0.1" &&
    url.port !== "" &&
    url.username === "" &&
    url.password === "" &&
    url.search === "" &&
    url.hash === "";
  return plain ? value.replace(/\/+$/u, "") : null;
}

function acceptanceClientId(value: string | undefined): string | null {
  return value !== undefined && CLIENT_ID_PATTERN.test(value) ? value : null;
}

export function resolveFreeCoachEndpoints(input: FreeCoachEndpointInput): FreeCoachEndpoints {
  const builtClientId = input.clientId === undefined ? GOOGLE_DESKTOP_CLIENT_ID : input.clientId;
  const acceptance = !input.app.isPackaged && input.hidden;
  const env = acceptance ? input.environment : {};
  const credits = env.ENDURAGENT_ACCEPTANCE_CREDITS_ENDPOINT;
  const fakeCredits = credits !== undefined && isLoopbackCreditsOrigin(credits) ? credits : null;
  const log = env.ENDURAGENT_ACCEPTANCE_GOOGLE_AUTHORIZE_LOG;
  return {
    googleClientId: acceptance
      ? acceptanceClientId(env.ENDURAGENT_ACCEPTANCE_GOOGLE_CLIENT_ID)
      : builtClientId,
    creditsOrigin: fakeCredits ?? FREE_COACH_CREDITS_ORIGIN,
    catalogCreditsOrigin: fakeCredits,
    openRouterBaseUrl: loopbackBaseUrl(env.ENDURAGENT_ACCEPTANCE_FREE_COACH_OPENROUTER),
    authorizeLog: log !== undefined && isAbsolute(log) ? log : null,
  };
}

export function freeCoachOffered(endpoints: Pick<FreeCoachEndpoints, "googleClientId">): boolean {
  return endpoints.googleClientId !== null;
}
