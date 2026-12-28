// View for /statechart: Codex OAuth two-process refresh, Intervals credential health probe, and 429 backoff.
type Vars = Record<string, unknown>;

const P2: Record<string, string> = {
  idle: "Idle",
  "loaded-1": "Loaded token gen 1",
  "reauth-wait": "Hit reauth; waiting before disk reload",
  "adopted-disk": "Adopted Process 1's fresh disk token (gen 2)",
  rerotated: "Re-rotated fresh disk token to gen 3!",
};

const BLOCK: Record<string, string> = {
  "0": "Open (not blocked)",
  "1": "Short backoff (10 s)",
  "2": "Long backoff (60 s)",
};

export const title = "Codex OAuth multi-process refresh and Intervals.icu health/rate-limit guards";

export const state = (v: Vars) => ({
  "OAuth tokens": `server=gen ${String(v.serverTok)}, disk=gen ${String(v.diskTok)}`,
  "Process 1": String(v.p1),
  "Process 2": P2[String(v.p2)] ?? String(v.p2),
  "Intervals health":
    v.probeState === "cleared-401"
      ? "Stale 403 probe cleared newer 401!"
      : `rejected=${String(v.credRejected)}, probe=${String(v.probeState)}`,
  "429 backoff":
    v.backoffShrank === true
      ? "Shrank from 60 s down to 10 s!"
      : (BLOCK[String(v.blockedLevel)] ?? String(v.blockedLevel)),
  "Blocked call":
    v.bypassedBlock === true
      ? "Hit network while blocked!"
      : v.shortCircuited === true
        ? "Short-circuited with synthetic 429"
        : "Not yet called",
});

const STEP: Record<string, string> = {
  P1LoadsSnapshot: "Process 1 loads auth-profiles.json snapshot (token gen 1)",
  P2LoadsSnapshot: "Process 2 loads auth-profiles.json snapshot (token gen 1)",
  P1RefreshesToken: "Process 1 refreshes token gen 1 -> server rotates to gen 2",
  P1SavesToken: "Process 1 saves token gen 2 to auth-profiles.json",
  P2HitsReauth: "Process 2 tries stale refresh token gen 1 -> server returns reauth",
  P2ReloadsDiskAfterReauth: "Process 2 reloads auth-profiles.json after retry delay",
  Intervals403StartsProbe: "403 response triggers confirmForbidden and starts athlete/0 probe",
  Intervals401MarksRejected: "Newer 401 response marks credential rejected",
  HealthProbeResolves2xx: "Earlier 403 probe resolves with 2xx",
  RateLimitReqAEnters: "Request A passes open rate-limit gate into baseFetch",
  RateLimitReqBEnters: "Request B concurrently passes open rate-limit gate into baseFetch",
  RateLimitReqA429Long: "Request A returns 429 Retry-After: 60 s",
  RateLimitReqB429Short: "Request B returns 429 Retry-After: 10 s",
  RateLimitSubsequentCall: "Subsequent request arrives while blockedUntil is active",
};

export const step = (action: string) => STEP[action] ?? action;
