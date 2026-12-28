---- MODULE OAuthIntervalsGuards ----
EXTENDS Naturals

\* Multi-process Codex OAuth Refresh Confirmation, Intervals.icu Credential Health
\* 403 Probe vs Newer 401 Race, and Intervals.icu 429 Retry-After Backoff Guards.
\*
\* Code anchors (sync commit 161fde5cb):
\*   - packages/core/src/auth/profiles.ts:
\*       refreshWithReauthConfirmation, getFreshToken, getFreshTokenExclusive
\*   - packages/core/src/intervals-credential-health.ts:
\*       markRejected, applyProbe, confirmForbidden, trackIntervalsCredentialHealth
\*   - packages/core/src/intervals-rate-limit.ts:
\*       respectIntervalsRetryAfter

CONSTANTS
  ReauthChecksDiskSnapshot,           \* profiles.ts: reauth retry adopts changed on-disk token instead of re-rotating
  ProbeGuardedAgainstNewer401,        \* intervals-credential-health.ts: stale 403 probe cannot clear a newer 401
  RateLimitBackoffMonotonic,          \* intervals-rate-limit.ts: shorter concurrent 429 never shrinks active backoff
  RateLimitShortCircuitsWhenBlocked   \* intervals-rate-limit.ts: active blockedUntil returns synthetic 429 without fetch

VARIABLES
  \* --- Codex OAuth two-process refresh ---
  serverTok,          \* 1..3: single-use refresh token generation currently valid on OAuth server
  diskTok,            \* 1..3: token generation saved in auth-profiles.json
  p1,                 \* "idle" | "loaded-1" | "got-2" | "done"
  p2,                 \* "idle" | "loaded-1" | "reauth-wait" | "adopted-disk" | "rerotated"

  \* --- Intervals credential health (403 probe vs newer 401) ---
  credRejected,       \* TRUE when key is in rejectedCredentials
  probeState,         \* "none" | "in-flight" | "done" | "cleared-401"
  saw401DuringProbe,  \* TRUE if a newer 401 arrived while a 403 probe was in flight

  \* --- Intervals 429 rate-limit backoff & short-circuit ---
  blockedLevel,       \* 0 (open) | 1 (short 10s backoff) | 2 (long 60s backoff)
  reqA,               \* "idle" | "in-flight" | "done" (returns 429 Retry-After: 60)
  reqB,               \* "idle" | "in-flight" | "done" (returns 429 Retry-After: 10)
  backoffShrank,      \* TRUE if a shorter 429 reduced blockedLevel from 2 to 1
  shortCircuited,     \* TRUE if a subsequent request returned synthetic 429 while blocked
  bypassedBlock       \* TRUE if a subsequent request hit baseFetch while blocked

vars == <<
  serverTok, diskTok, p1, p2,
  credRejected, probeState, saw401DuringProbe,
  blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
>>

TypeOK ==
  /\ serverTok \in {1, 2, 3}
  /\ diskTok \in {1, 2, 3}
  /\ p1 \in {"idle", "loaded-1", "got-2", "done"}
  /\ p2 \in {"idle", "loaded-1", "reauth-wait", "adopted-disk", "rerotated"}
  /\ credRejected \in BOOLEAN
  /\ probeState \in {"none", "in-flight", "done", "cleared-401"}
  /\ saw401DuringProbe \in BOOLEAN
  /\ blockedLevel \in {0, 1, 2}
  /\ reqA \in {"idle", "in-flight", "done"}
  /\ reqB \in {"idle", "in-flight", "done"}
  /\ backoffShrank \in BOOLEAN
  /\ shortCircuited \in BOOLEAN
  /\ bypassedBlock \in BOOLEAN

Init ==
  /\ serverTok = 1
  /\ diskTok = 1
  /\ p1 = "idle"
  /\ p2 = "idle"
  /\ credRejected = FALSE
  /\ probeState = "none"
  /\ saw401DuringProbe = FALSE
  /\ blockedLevel = 0
  /\ reqA = "idle"
  /\ reqB = "idle"
  /\ backoffShrank = FALSE
  /\ shortCircuited = FALSE
  /\ bypassedBlock = FALSE

\* ---------------------------------------------------------------- Codex OAuth Multi-Process Refresh

\* Process 1 loads auth-profiles.json snapshot (token gen 1) on 401.
P1LoadsSnapshot ==
  /\ p1 = "idle"
  /\ diskTok = 1
  /\ p1' = "loaded-1"
  /\ UNCHANGED <<
       serverTok, diskTok, p2,
       credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* Process 2 also loads auth-profiles.json snapshot (token gen 1) before Process 1 saves.
P2LoadsSnapshot ==
  /\ p2 = "idle"
  /\ diskTok = 1
  /\ p2' = "loaded-1"
  /\ UNCHANGED <<
       serverTok, diskTok, p1,
       credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* Process 1 calls refreshCodexToken(R1): server rotates single-use R1 -> (A2, R2).
P1RefreshesToken ==
  /\ p1 = "loaded-1"
  /\ serverTok = 1
  /\ serverTok' = 2
  /\ p1' = "got-2"
  /\ UNCHANGED <<
       diskTok, p2,
       credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* Process 1 persists (A2, R2) via compareAndSaveStoredProfile (CAS succeeds: diskTok 1 -> 2).
P1SavesToken ==
  /\ p1 = "got-2"
  /\ diskTok = 1
  /\ diskTok' = 2
  /\ p1' = "done"
  /\ UNCHANGED <<
       serverTok, p2,
       credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* Process 2 calls refreshCodexToken(R1) after Process 1 consumed R1 -> server returns reauth.
P2HitsReauth ==
  /\ p2 = "loaded-1"
  /\ serverTok = 2
  /\ p2' = "reauth-wait"
  /\ UNCHANGED <<
       serverTok, diskTok, p1,
       credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* After REFRESH_RETRY_DELAY_MS, Process 2 reloads onDisk = loadOAuthProfileSnapshot(name)
\* and sees Process 1's fresh (A2, R2) on disk (profiles.ts:124-130).
\* Without checking onDisk against initial, Process 2 calls refreshCodexToken(R2) and
\* re-rotates the fresh token into (A3, R3).
P2ReloadsDiskAfterReauth ==
  /\ p2 = "reauth-wait"
  /\ diskTok = 2
  /\ IF ReauthChecksDiskSnapshot
     THEN /\ p2' = "adopted-disk"
          /\ UNCHANGED <<serverTok, diskTok>>
     ELSE /\ p2' = "rerotated"
          /\ serverTok' = 3
          /\ diskTok' = 3
  /\ UNCHANGED <<
       p1, credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* ---------------------------------------------------------------- Intervals Credential Health

\* A 403 response triggers confirmForbidden -> starts async athlete/0 probe.
Intervals403StartsProbe ==
  /\ ~credRejected
  /\ probeState = "none"
  /\ probeState' = "in-flight"
  /\ UNCHANGED <<
       serverTok, diskTok, p1, p2, credRejected, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* A concurrent request receives 401 -> recordIntervalsCredentialResponse calls markRejected.
Intervals401MarksRejected ==
  /\ ~credRejected
  /\ credRejected' = TRUE
  /\ saw401DuringProbe' = (saw401DuringProbe \/ probeState = "in-flight")
  /\ UNCHANGED <<
       serverTok, diskTok, p1, p2, probeState,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* Earlier 403 probe resolves with 2xx ("accepted") -> applyProbe(key, "accepted").
\* Unless guarded against a newer 401, clearRejected(key) wipes out the 401 rejection.
HealthProbeResolves2xx ==
  /\ probeState = "in-flight"
  /\ IF ProbeGuardedAgainstNewer401 /\ credRejected
     THEN /\ probeState' = "done"
          /\ UNCHANGED credRejected
     ELSE /\ credRejected' = FALSE
          /\ probeState' = IF saw401DuringProbe THEN "cleared-401" ELSE "done"
  /\ UNCHANGED <<
       serverTok, diskTok, p1, p2, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* ---------------------------------------------------------------- Intervals Rate-Limit Backoff

\* Request A passes the open blockedUntil gate and enters baseFetch.
RateLimitReqAEnters ==
  /\ reqA = "idle"
  /\ blockedLevel = 0
  /\ reqA' = "in-flight"
  /\ UNCHANGED <<
       serverTok, diskTok, p1, p2, credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* Request B concurrently passes the open blockedUntil gate before Request A responds.
RateLimitReqBEnters ==
  /\ reqB = "idle"
  /\ blockedLevel = 0
  /\ reqB' = "in-flight"
  /\ UNCHANGED <<
       serverTok, diskTok, p1, p2, credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqA, backoffShrank, shortCircuited, bypassedBlock
     >>

\* Request A returns 429 with a long Retry-After (level 2).
RateLimitReqA429Long ==
  /\ reqA = "in-flight"
  /\ reqA' = "done"
  /\ blockedLevel' = 2
  /\ UNCHANGED <<
       serverTok, diskTok, p1, p2, credRejected, probeState, saw401DuringProbe,
       reqB, backoffShrank, shortCircuited, bypassedBlock
     >>

\* Request B returns 429 with a shorter Retry-After (level 1).
\* Without a monotonic max check, blockedUntil.set overwrites level 2 down to level 1.
RateLimitReqB429Short ==
  /\ reqB = "in-flight"
  /\ reqB' = "done"
  /\ IF RateLimitBackoffMonotonic
     THEN /\ blockedLevel' = IF blockedLevel > 1 THEN blockedLevel ELSE 1
          /\ UNCHANGED backoffShrank
     ELSE /\ blockedLevel' = 1
          /\ backoffShrank' = (backoffShrank \/ blockedLevel = 2)
  /\ UNCHANGED <<
       serverTok, diskTok, p1, p2, credRejected, probeState, saw401DuringProbe,
       reqA, shortCircuited, bypassedBlock
     >>

\* A subsequent caller invokes the wrapped fetch while blockedUntil is active (> 0).
\* With RateLimitShortCircuitsWhenBlocked, it fails fast with synthetic 429 without baseFetch.
RateLimitSubsequentCall ==
  /\ blockedLevel > 0
  /\ ~shortCircuited
  /\ ~bypassedBlock
  /\ IF RateLimitShortCircuitsWhenBlocked
     THEN /\ shortCircuited' = TRUE
          /\ UNCHANGED bypassedBlock
     ELSE /\ bypassedBlock' = TRUE
          /\ UNCHANGED shortCircuited
  /\ UNCHANGED <<
       serverTok, diskTok, p1, p2, credRejected, probeState, saw401DuringProbe,
       blockedLevel, reqA, reqB, backoffShrank
     >>

Next ==
  \/ P1LoadsSnapshot
  \/ P2LoadsSnapshot
  \/ P1RefreshesToken
  \/ P1SavesToken
  \/ P2HitsReauth
  \/ P2ReloadsDiskAfterReauth
  \/ Intervals403StartsProbe
  \/ Intervals401MarksRejected
  \/ HealthProbeResolves2xx
  \/ RateLimitReqAEnters
  \/ RateLimitReqBEnters
  \/ RateLimitReqA429Long
  \/ RateLimitReqB429Short
  \/ RateLimitSubsequentCall

Spec == Init /\ [][Next]_vars

\* ---------------------------------------------------------------- Invariants

\* Finding CLI-4 (HIGH):
\* When Process 2 hits reauth because Process 1 already rotated the OAuth token on disk,
\* refreshWithReauthConfirmation adopts the fresh disk token instead of re-rotating it.
RefreshReauthUsesFreshDiskToken ==
  p2 /= "rerotated" /\ serverTok <= 2

\* Finding CLI-6 (MEDIUM):
\* An earlier 403 health probe resolving 2xx cannot clear a newer 401 rejection,
\* and a concurrent shorter 429 Retry-After cannot shrink an active longer backoff window.
HealthProbeCannotClearNewer401 ==
  (saw401DuringProbe => credRejected) /\ ~backoffShrank

\* Regression Guard (holds on 161fde5cb):
\* While blockedUntil is active, subsequent calls fail fast with synthetic 429
\* without hitting the network (baseFetch).
RateLimitBlockShortCircuitsCalls ==
  ~bypassedBlock

\* ---------------------------------------------------------------- Witnesses (must fail)

WitnessP2ReauthAfterP1Save ==
  ~(p2 \in {"adopted-disk", "rerotated"})

WitnessProbeRaceAndConcurrent429 ==
  ~(saw401DuringProbe /\ probeState \in {"done", "cleared-401"} /\ reqA = "done" /\ reqB = "done")

WitnessBlockedCallObserved ==
  ~(shortCircuited \/ bypassedBlock)

====
