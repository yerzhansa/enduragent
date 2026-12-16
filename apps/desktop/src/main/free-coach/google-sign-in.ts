import {
  LOOPBACK_INACTIVE_PAGE,
  LOOPBACK_LISTEN_HOST,
  loopbackResultPage,
  positiveTimeout,
  runLoopbackSignIn,
  type FreeCoachGoogleCode,
  type LoopbackCallbackOutcome,
  type LoopbackSignInPhase,
  type LoopbackSignInStop,
} from "@enduragent/core";

export const GOOGLE_AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const FREE_COACH_CALLBACK_PATH = "/free-coach/callback";
const AUTHORIZATION_TIMEOUT_MS = 5 * 60 * 1000;

type GoogleRefusal = "access-denied";

class GoogleSignInStop extends Error {
  constructor(readonly reason: GoogleRefusal | LoopbackSignInStop) {
    super(`Google sign-in stopped: ${reason}`);
    this.name = "GoogleSignInStop";
  }
}

export type GoogleSignInResult<Result> =
  | { readonly kind: "exchanged"; readonly value: Result }
  | { readonly kind: "canceled" }
  | { readonly kind: "not-finished" };

export interface GoogleSignInOptions<Result> {
  readonly clientId: string;
  readonly openExternal: (url: string) => Promise<void>;
  readonly onAuthorizeUrl?: (url: string) => void;
  readonly onPhase?: (phase: LoopbackSignInPhase) => void;
  readonly signal: AbortSignal;
  readonly timeoutMs?: number;
  readonly exchange: (google: FreeCoachGoogleCode) => Promise<Result>;
}

export type GoogleSignIn = <Result>(
  options: GoogleSignInOptions<Result>,
) => Promise<GoogleSignInResult<Result>>;

const RECEIVED_PAGE = loopbackResultPage(
  "Almost done",
  "Return to Enduragent while it finishes signing in. You can close this tab.",
);
const DENIED_PAGE = loopbackResultPage(
  "Sign-in wasn’t finished",
  "Nothing was saved. Return to Enduragent to try again.",
);

export function buildGoogleAuthorizeUrl(input: {
  readonly clientId: string;
  readonly redirectUri: string;
  readonly state: string;
  readonly challenge: string;
}): string {
  const url = new URL(GOOGLE_AUTHORIZE_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email");
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("state", input.state);
  return url.toString();
}

function readCallback(url: URL, state: string): LoopbackCallbackOutcome<GoogleRefusal> | null {
  if (url.searchParams.get("state") !== state) return null;
  const code = url.searchParams.get("code");
  if (url.searchParams.has("error") || code === null || code.length === 0) {
    return { refused: "access-denied" };
  }
  return { code };
}

export const signInWithGoogle: GoogleSignIn = async (options) => {
  const browserFailed = new AbortController();
  try {
    const value = await runLoopbackSignIn({
      hooks: {
        openExternal: options.openExternal,
        ...(options.onAuthorizeUrl === undefined ? {} : { onAuthorizeUrl: options.onAuthorizeUrl }),
        ...(options.onPhase === undefined ? {} : { onPhase: options.onPhase }),
        onBrowserOpenFailed: () => browserFailed.abort(),
        signal: AbortSignal.any([options.signal, browserFailed.signal]),
      },
      authorizationTimeoutMs: positiveTimeout(options.timeoutMs, AUTHORIZATION_TIMEOUT_MS),
      redirectHost: LOOPBACK_LISTEN_HOST,
      callbackPath: FREE_COACH_CALLBACK_PATH,
      readCallback,
      pages: {
        received: RECEIVED_PAGE,
        inactive: LOOPBACK_INACTIVE_PAGE,
        refused: { "access-denied": DENIED_PAGE },
      },
      authorizeUrl: ({ redirectUri, state, challenge }) =>
        buildGoogleAuthorizeUrl({ clientId: options.clientId, redirectUri, state, challenge }),
      exchange: (code, codeVerifier, redirectUri) =>
        options.exchange({ code, codeVerifier, redirectUri }),
      fail: (reason) => new GoogleSignInStop(reason),
    });
    return { kind: "exchanged", value };
  } catch (error) {
    if (!(error instanceof GoogleSignInStop)) throw error;
    const canceled = error.reason === "cancelled" && !browserFailed.signal.aborted;
    return canceled ? { kind: "canceled" } : { kind: "not-finished" };
  }
};
