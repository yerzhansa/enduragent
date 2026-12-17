----------------------------- MODULE FreeCoach -----------------------------
EXTENDS Naturals

(*
  Free Coach on Enduragent Desktop (spec 005, "Free Coach state machine"):
  the Google sign-in, the Free Coach key on this computer, the credits and
  the Chat notices, Switch AI, Sign out and Delete Enduragent account.

  The model has three sides.
  - This computer: the Free Coach state, its key, the selected AI, the chat
    queue, the event markers and the shared free-model offer.
  - The Credits service and OpenRouter: the account, its grant, whether the
    key on this computer is still the account's current key, and the balance.
  - A second computer, which can sign in and so take the key, or delete the
    account, at any time.

  TLC picks every answer of Google, the Credits service and OpenRouter from
  the answers that the Credits service contract allows in that state, and a
  few more that ../SKILL.md lists.

  The balance is a band, never a number:
  - "plenty": above the line where Chat shows the low-credits notice (FR-042).
  - "low":    Chat shows the low-credits notice, and a key read is above the
              out-of-credits line of FR-048.
  - "thin":   Chat shows the low-credits notice after a balance read, and a
              key read is at or below the out-of-credits line of FR-048.
  - "empty":  no whole credit is left.

  Without is the set of design rules that are taken out, as in the
  verify-desktop-chat models. ../scripts/check.ts takes out one rule at a
  time and expects the rule's property to break.
*)

CONSTANTS
  Msgs,     \* how many messages the athlete writes in one run
  Without   \* the design rules that are taken out

AllRules == {
  "sign-out-removes-the-key", "switch-removes-the-key", "erase-removes-the-key",
  "keep-the-key-until-erased",
  "check-the-marker", "rotation-keeps-the-markers", "sign-out-keeps-the-markers",
  "erase-keeps-the-markers",
  "no-free-route-for-free-coach", "connect-hides-the-offer",
  "one-sign-in",
  "clear-the-key-last", "a-stopped-switch-goes-back",
  "a-403-is-not-a-401", "a-refused-read-fails-the-reply",
  "read-the-key-first", "only-a-thin-read-runs-out",
  "turns-go-to-openrouter", "catalog-read-carries-no-chat",
  "sign-in-times-out", "erase-times-out", "key-read-times-out",
  "a-thin-rotation-runs-out", "delete-waits-for-the-sign-in",
  "a-balance-read-keeps-out-of-credits", "no-credits-keeps-the-selected-lane",
  "a-thin-rotation-keeps-the-selected-lane", "a-kept-lane-fires-nothing",
  "erase-keeps-another-lane", "other-device-waits-for-the-athlete",
  "drop-an-old-key-answer" }

ASSUME Without \subseteq AllRules
ASSUME Msgs \in Nat

On(rule) == rule \notin Without

FcStates == {
  "SignedOut", "SigningIn", "Paused", "Connected", "Low", "OutOfCredits",
  "OtherDevice", "Switching", "EraseWithKey", "GoogleForErase", "EraseWithCode" }
Working == {"Connected", "Low"}                         \* a Free Coach turn can go
Steady == {"Connected", "Low", "OutOfCredits", "OtherDevice"}   \* Free Coach is the AI, no flow runs
Deleting == {"EraseWithKey", "GoogleForErase", "EraseWithCode"}
Bands == {"plenty", "low", "thin", "empty"}
Events == {"low", "exhausted"}   \* free_credits_low, free_credits_exhausted
Codes == {"none", "401", "402", "403-limit", "403-other", "404", "rotated", "noCredits"}
Reads == {"none", "pending", "thin", "more", "failed", "refused"}

VARIABLES
  fc,       \* the Free Coach state on this computer
  back,     \* Before: the state and whether a key was stored, when a sign-in, switch or delete started
  key,      \* the Free Coach key on this computer: none, current, or stale (rotated or erased elsewhere)
  ai,       \* the selected AI: none, free (Free Coach) or other (one of the four existing lanes)
  account,  \* the account at the Credits service: its grant and its balance band
  signIns,  \* Google sign-ins that run at this moment
  chat,     \* the chat queue: messages still to write, waiting, sent, and a failed reply that holds the queue
  marks,    \* the event markers on this computer
  fired,    \* how many times each event fired for the current grant
  offer,    \* the shared free-model offer shows
  call,     \* what this step sent to the Credits service
  cause     \* the OpenRouter or Credits service answer this step handled; read = "pending" while a key read runs

vars == <<fc, back, key, ai, account, signIns, chat, marks, fired, offer, call, cause>>

Min2(n) == IF n > 2 THEN 2 ELSE n
Lower(b) == CASE b = "plenty" -> "low" [] b = "low" -> "thin" [] OTHER -> "empty"
(* Where a rotated answer goes: at or below the FR-048 line is out of credits (CL-005). *)
RotatedState(b) ==
  CASE b = "plenty" -> "Connected"
    [] b = "low" \/ (b = "thin" /\ ~On("a-thin-rotation-runs-out")) -> "Low"
    [] OTHER -> "OutOfCredits"

HasKey == key # "none"
Here == [state |-> fc, hadKey |-> HasKey]
Home == [state |-> "SignedOut", hadKey |-> FALSE]
NewGrant == [low |-> 0, exhausted |-> 0]
NoCause == [code |-> "none", read |-> "none"]
(* A step that hears nothing from OpenRouter keeps a key read that runs. *)
Quiet == IF cause.read = "pending" THEN cause ELSE NoCause
(* Desktop stops the turn that is out, and its message waits again. *)
Aborted == [chat EXCEPT !.sending = 0, !.waiting = @ + chat.sending]

(* Desktop sends event e, starting from markers m and counts f. *)
Fire(e, m, f) ==
  IF e \in m /\ On("check-the-marker")
  THEN marks' = m /\ fired' = f
  ELSE marks' = m \cup {e} /\ fired' = [f EXCEPT ![e] = Min2(@ + 1)]
FireFor(s, m, f) ==
  CASE s = "Low" -> Fire("low", m, f)
    [] s = "OutOfCredits" -> Fire("exhausted", m, f)
    [] OTHER -> marks' = m /\ fired' = f
NoFire == UNCHANGED <<marks, fired>>

Init ==
  /\ fc = "SignedOut"
  /\ back = Home
  /\ key = "none"
  /\ ai \in {"none", "other"}
  /\ account \in {[grant |-> "none", band |-> "plenty"], [grant |-> "erased", band |-> "empty"]}
                 \cup {[grant |-> "active", band |-> b] : b \in Bands}
  /\ signIns = 0
  /\ chat = [left |-> Msgs, waiting |-> 0, sending |-> 0, held |-> FALSE]
  /\ marks = {}
  /\ fired = NewGrant
  /\ offer = FALSE
  /\ call = "none"
  /\ cause = NoCause

(* ---- the athlete ---- *)

AthleteWrites ==
  /\ chat.left > 0
  /\ chat' = [chat EXCEPT !.left = @ - 1, !.waiting = @ + 1]
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, signIns, marks, fired, offer>>

(* Continue with Google in the AI choice, Sign in again, or Try again when paused. *)
AthleteStartsSignIn ==
  /\ fc \in {"SignedOut", "Paused", "OutOfCredits", "OtherDevice"}
  /\ signIns = 0
  /\ fc' = "SigningIn" /\ back' = Here /\ signIns' = signIns + 1
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<key, ai, account, chat, marks, fired, offer>>

(* A second click brings the running sign-in to the front. *)
AthleteClicksGoogleAgain ==
  /\ fc = "SigningIn"
  /\ signIns' = IF On("one-sign-in") THEN signIns ELSE Min2(signIns + 1)
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, chat, marks, fired, offer>>

(* Cancel in Desktop, a Google cancel, the loopback timeout, or no browser. *)
SignInStops ==
  /\ fc = "SigningIn"
  /\ fc' = back.state /\ back' = Home /\ signIns' = 0
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<key, ai, account, chat, marks, fired, offer>>

(* The loopback sign-in times out by itself (FR-015). *)
SignInTimesOut == On("sign-in-times-out") /\ SignInStops

AthleteLeavesPaused ==
  /\ fc = "Paused"
  /\ fc' = "SignedOut"
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<back, key, ai, account, signIns, chat, marks, fired, offer>>

AthleteConnectsOwnAi ==
  /\ fc = "SignedOut" /\ ai # "other"
  /\ ai' = "other"
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, account, signIns, chat, marks, fired, offer>>

AthleteStartsSwitch ==
  /\ fc \in Steady
  /\ fc' = "Switching" /\ back' = Here
  /\ key' = IF On("clear-the-key-last") THEN key ELSE "none"
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<ai, account, signIns, chat, marks, fired, offer>>

NewLaneConnects ==
  /\ fc = "Switching"
  /\ fc' = "SignedOut" /\ ai' = "other" /\ back' = Home
  /\ key' = IF On("switch-removes-the-key") THEN "none" ELSE key
  /\ chat' = Aborted
  /\ call' = "none" /\ cause' = NoCause
  /\ UNCHANGED <<account, signIns, marks, fired, offer>>

(* The athlete cancels the other lane's connect, or it fails. *)
SwitchStops ==
  /\ fc = "Switching"
  /\ IF On("a-stopped-switch-goes-back")
     THEN fc' = back.state /\ UNCHANGED ai
     ELSE fc' = "SignedOut" /\ ai' = "none"
  /\ back' = Home
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<key, account, signIns, chat, marks, fired, offer>>

AthleteSignsOut ==
  /\ fc \in Steady
  /\ fc' = "SignedOut" /\ ai' = "none"
  /\ key' = IF On("sign-out-removes-the-key") THEN "none" ELSE key
  /\ marks' = IF On("sign-out-keeps-the-markers") THEN marks ELSE {}
  /\ chat' = Aborted
  /\ call' = "none" /\ cause' = NoCause
  /\ UNCHANGED <<back, account, signIns, fired, offer>>

(* Delete Enduragent account, confirmed. From Settings › Privacy when signed out,
   which shows it only when this computer used Free Coach before (FR-067).
   Settings and Privacy stay open during a sign-in, so the athlete can reach the
   button then; Desktop disables it while a sign-in runs (CL-007). *)
AthleteConfirmsDelete ==
  /\ \/ fc \in Steady
     \/ fc = "SignedOut" /\ account.grant # "none"
     \/ fc = "SigningIn" /\ account.grant # "none"
  /\ On("delete-waits-for-the-sign-in") => signIns = 0
  /\ back' = Here
  /\ IF HasKey
     THEN fc' = "EraseWithKey" /\ signIns' = signIns /\ call' = "erase"
     ELSE fc' = "GoogleForErase" /\ signIns' = signIns + 1 /\ call' = "none"
  /\ cause' = Quiet
  /\ UNCHANGED <<key, ai, account, chat, marks, fired, offer>>

AthleteRetries ==
  /\ chat.held
  /\ chat' = [chat EXCEPT !.held = FALSE]
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, signIns, marks, fired, offer>>

AthleteDiscards ==
  /\ chat.held /\ chat.waiting > 0
  /\ chat' = [chat EXCEPT !.held = FALSE, !.waiting = @ - 1]
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, signIns, marks, fired, offer>>

AthleteAnswersTheOffer ==
  /\ offer
  /\ offer' = FALSE
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, signIns, chat, marks, fired>>

(* ---- Google and the Credits service: the sign-in ---- *)

(* Desktop stores the key, selects Free Coach and hides the shared offer. *)
Connects(to, m, f) ==
  /\ fc' = to /\ key' = "current" /\ ai' = "free" /\ back' = Home
  /\ offer' = IF On("connect-hides-the-offer") THEN FALSE ELSE offer
  /\ chat' = Aborted
  /\ FireFor(to, m, f)

Granted ==
  /\ fc = "SigningIn" /\ account.grant = "none"
  /\ account' = [grant |-> "active", band |-> "plenty"]
  /\ Connects("Connected", {}, NewGrant)
  /\ signIns' = 0 /\ call' = "grant" /\ cause' = NoCause

(* An answer that leaves no credit for a reply, while another lane is selected:
   Desktop stores no key, that lane stays selected, and the sign-in goes back to
   Before with no event (CL-009, CL-010). *)
KeepsTheSelectedLane ==
  /\ fc' = back.state /\ back' = Home /\ UNCHANGED <<key, ai, chat, offer>>
  /\ IF On("a-kept-lane-fires-nothing") THEN NoFire ELSE Fire("exhausted", marks, fired)

(* The Credits service contract answers noCredits when no whole credit is left.
   The model also lets it answer rotated then, which is more than it does.
   At or below the FR-048 line, a rotated answer keeps another lane that is
   selected (CL-010); otherwise it is out of credits with the new key (CL-005). *)
Rotated ==
  /\ fc = "SigningIn" /\ account.grant = "active"
  /\ signIns' = 0 /\ call' = "grant" /\ cause' = [code |-> "rotated", read |-> "none"]
  /\ UNCHANGED account
  /\ IF /\ ai = "other" /\ account.band \in {"thin", "empty"}
        /\ On("a-thin-rotation-keeps-the-selected-lane")
     THEN KeepsTheSelectedLane
     ELSE Connects(RotatedState(account.band),
                   IF On("rotation-keeps-the-markers") THEN marks ELSE {}, fired)

(* No key. While another lane is selected, it stays selected (CL-009). Otherwise
   Free Coach becomes or stays the AI, out of credits (D-018). *)
NoCredits ==
  /\ fc = "SigningIn"
  /\ \/ account.grant = "erased"
     \/ account.grant = "active" /\ account.band = "empty"
  /\ signIns' = 0 /\ call' = "grant"
  /\ cause' = [code |-> "noCredits", read |-> "none"]
  /\ UNCHANGED account
  /\ IF ai = "other" /\ On("no-credits-keeps-the-selected-lane")
     THEN KeepsTheSelectedLane
     ELSE /\ fc' = "OutOfCredits" /\ key' = "none" /\ ai' = "free" /\ back' = Home
          /\ offer' = IF On("connect-hides-the-offer") THEN FALSE ELSE offer
          /\ chat' = Aborted
          /\ Fire("exhausted", marks, fired)

(* New free grants are paused; only an account with no grant gets this. *)
GrantsPaused ==
  /\ fc = "SigningIn" /\ account.grant = "none"
  /\ fc' = "Paused" /\ back' = Home
  /\ signIns' = 0 /\ call' = "grant" /\ cause' = Quiet
  /\ UNCHANGED <<key, ai, account, chat, marks, fired, offer>>

(* google_auth_failed, invalid_request, rate_limited or unavailable: Desktop
   keeps the state and key it had (FR-016, FR-016a). *)
SignInFails ==
  /\ fc = "SigningIn"
  /\ fc' = back.state /\ back' = Home
  /\ signIns' = 0 /\ call' = "grant" /\ cause' = Quiet
  /\ UNCHANGED <<key, ai, account, chat, marks, fired, offer>>

(* The Credits service granted or rotated, but its answer never came back. *)
SignInAnswerLost ==
  /\ fc = "SigningIn"
  /\ account.grant \in {"none", "active"}
  /\ account' = IF account.grant = "none"
                THEN [grant |-> "active", band |-> "plenty"] ELSE account
  /\ fired' = IF account.grant = "none" THEN NewGrant ELSE fired
  /\ key' = IF key = "current" THEN "stale" ELSE key
  /\ fc' = back.state /\ back' = Home
  /\ signIns' = 0 /\ call' = "grant" /\ cause' = Quiet
  /\ UNCHANGED <<ai, chat, marks, offer>>

(* ---- the Credits service: erase ---- *)

Erased ==
  /\ fc \in {"EraseWithKey", "EraseWithCode"}
  /\ fc = "EraseWithKey" => key = "current"
  /\ account' = [grant |-> "erased", band |-> "empty"]
  /\ key' = IF On("erase-removes-the-key") \/ key = "none" THEN "none" ELSE "stale"
  /\ fc' = "SignedOut" /\ back' = Home
  /\ ai' = IF ai = "free" \/ ~On("erase-keeps-another-lane") THEN "none" ELSE ai
  /\ marks' = IF On("erase-keeps-the-markers") THEN marks ELSE {}
  /\ chat' = Aborted
  /\ call' = "none" /\ cause' = NoCause
  /\ UNCHANGED <<signIns, fired, offer>>

(* An error or no connection: the account is not deleted (FR-063). *)
EraseFails ==
  /\ fc \in {"EraseWithKey", "EraseWithCode"}
  /\ fc' = back.state /\ back' = Home
  /\ key' = IF On("keep-the-key-until-erased") THEN key ELSE "none"
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<ai, account, signIns, chat, marks, fired, offer>>

(* The Credits service erased the account, but its answer never came back. *)
EraseAnswerLost ==
  /\ fc \in {"EraseWithKey", "EraseWithCode"}
  /\ fc = "EraseWithKey" => key = "current"
  /\ account' = [grant |-> "erased", band |-> "empty"]
  /\ key' = IF ~On("keep-the-key-until-erased") THEN "none"
            ELSE IF key = "current" THEN "stale" ELSE key
  /\ fc' = back.state /\ back' = Home
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<ai, signIns, chat, marks, fired, offer>>

(* 401: the stored key is not the account's current key (FR-064). *)
EraseKeyRefused ==
  /\ fc = "EraseWithKey" /\ key = "stale"
  /\ fc' = "GoogleForErase" /\ signIns' = signIns + 1
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<back, key, ai, account, chat, marks, fired, offer>>

EraseSignInDone ==
  /\ fc = "GoogleForErase"
  /\ fc' = "EraseWithCode" /\ signIns' = 0
  /\ call' = "erase" /\ cause' = Quiet
  /\ UNCHANGED <<back, key, ai, account, chat, marks, fired, offer>>

EraseSignInStops ==
  /\ fc = "GoogleForErase"
  /\ fc' = back.state /\ back' = Home /\ signIns' = 0
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<key, ai, account, chat, marks, fired, offer>>

(* Desktop gives up on an erase or its Google step that does not answer (FR-063). *)
EraseTimesOut ==
  \/ On("erase-times-out") /\ EraseFails
  \/ On("sign-in-times-out") /\ EraseSignInStops

(* ---- a second computer ---- *)

(* Also with no whole credit left, which is more than the Credits service does. *)
SecondComputerTakesTheKey ==
  /\ account.grant = "active" /\ key = "current"
  /\ key' = "stale"
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, ai, account, signIns, chat, marks, fired, offer>>

(* The second computer holds the current key and spends from the same balance. *)
SecondComputerSpends ==
  /\ account.grant = "active" /\ account.band # "empty" /\ key # "current"
  /\ account' = [account EXCEPT !.band = Lower(@)]
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, signIns, chat, marks, fired, offer>>

SecondComputerDeletes ==
  /\ account.grant = "active"
  /\ account' = [grant |-> "erased", band |-> "empty"]
  /\ key' = IF key = "current" THEN "stale" ELSE key
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, ai, signIns, chat, marks, fired, offer>>

(* ---- OpenRouter ---- *)

SendTurn ==
  /\ ai = "free" /\ fc \in Working
  /\ chat.waiting > 0 /\ chat.sending = 0 /\ ~chat.held
  /\ cause.read # "pending"
  /\ chat' = [chat EXCEPT !.waiting = @ - 1, !.sending = 1]
  /\ call' = IF On("turns-go-to-openrouter") THEN "none" ELSE "chat"
  /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, signIns, marks, fired, offer>>

(* What OpenRouter can answer to a Free Coach turn. A key-limit 403 can come
   wherever a 402 can. *)
TurnCodes ==
  IF key # "current" THEN {"401"}
  ELSE IF account.band = "empty" THEN {"402", "403-limit", "403-other", "404"}
  ELSE {"ok", "402", "403-limit", "403-other", "404"}

ReplyArrives ==
  /\ chat.sending = 1 /\ "ok" \in TurnCodes
  /\ chat' = [chat EXCEPT !.sending = 0]
  /\ account' \in {account, [account EXCEPT !.band = Lower(@)]}
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, signIns, marks, fired, offer>>

(* A refused turn after Desktop left the state that sent it changes nothing else. *)
LateRefusal ==
  /\ chat' = Aborted
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, signIns, marks, fired, offer>>

ToOtherDevice(code) ==
  /\ fc' = "OtherDevice" /\ chat' = Aborted /\ NoFire
  /\ call' = "none" /\ cause' = [code |-> code, read |-> "none"]
  /\ UNCHANGED offer

(* 402 or a key-limit 403: read limit_remaining before any notice (FR-048). *)
CreditCheck(code) ==
  /\ chat' = Aborted
  /\ offer' = IF code = "402" /\ ~On("no-free-route-for-free-coach") THEN TRUE ELSE offer
  /\ call' = "none"
  /\ IF On("read-the-key-first")
     THEN fc' = fc /\ NoFire /\ cause' = [code |-> code, read |-> "pending"]
     ELSE /\ fc' = "OutOfCredits" /\ Fire("exhausted", marks, fired)
          /\ cause' = [code |-> code, read |-> "none"]

(* A model failure (FR-024): Desktop reads the catalog again, and the reply fails. *)
ModelFailure(code) ==
  /\ fc' = fc /\ NoFire /\ UNCHANGED offer
  /\ chat' = [Aborted EXCEPT !.held = TRUE]
  /\ call' = IF On("catalog-read-carries-no-chat") THEN "catalog" ELSE "chat"
  /\ cause' = [code |-> code, read |-> "none"]

(* A 401 also moves Free Coach to "Signed in on another device" when it comes
   back after Free Coach left Connected or Low, as long as Free Coach holds a key
   and no flow runs. *)
TurnRefused ==
  /\ chat.sending = 1
  /\ \E code \in TurnCodes \ {"ok"} :
       IF code = "401" /\ fc \in Steady \ Working /\ ai = "free" /\ HasKey
       THEN /\ UNCHANGED <<back, key, ai, account, signIns>> /\ ToOtherDevice(code)
       ELSE IF fc \notin Working \/ ai # "free" THEN LateRefusal
       ELSE /\ UNCHANGED <<back, key, ai, account, signIns>>
            /\ IF code = "401" THEN ToOtherDevice(code)
               ELSE IF code \in {"403-limit", "403-other"} /\ ~On("a-403-is-not-a-401")
               THEN ToOtherDevice(code)
               ELSE IF code \in {"402", "403-limit"} THEN CreditCheck(code)
               ELSE ModelFailure(code)

(* What GET /key answers to the key read of FR-048. *)
ReadResults ==
  CASE key = "current" ->
         {IF account.band \in {"thin", "empty"} THEN "thin" ELSE "more", "failed"}
    [] key = "stale" -> {"refused", "failed"}
    [] OTHER -> {"failed"}

KeyRead(r) ==
  /\ cause.read = "pending"
  /\ call' = "none"
  /\ UNCHANGED <<back, key, ai, account, signIns, offer>>
  /\ IF fc \notin Working \/ ai # "free"
     THEN cause' = NoCause /\ UNCHANGED <<fc, chat, marks, fired>>
     ELSE
       /\ cause' = [code |-> cause.code, read |-> r]
       /\ IF r = "thin" \/ (r = "more" /\ ~On("only-a-thin-read-runs-out"))
          THEN fc' = "OutOfCredits" /\ Fire("exhausted", marks, fired) /\ UNCHANGED chat
          ELSE IF r = "refused" /\ ~On("a-refused-read-fails-the-reply")
          THEN fc' = "OtherDevice" /\ NoFire /\ UNCHANGED chat
          \* "Free Coach is unavailable right now": a failed reply. A read in the
          \* low band also shows the low-credits notice (FR-042).
          ELSE IF r = "more" /\ fc = "Connected" /\ account.band = "low"
          THEN fc' = "Low" /\ Fire("low", marks, fired) /\ chat' = [chat EXCEPT !.held = TRUE]
          ELSE fc' = fc /\ NoFire /\ chat' = [chat EXCEPT !.held = TRUE]

KeyReadAnswers == \E r \in ReadResults : KeyRead(r)

(* Desktop gives up on a key read that does not answer, as on a failed read. *)
KeyReadTimesOut == On("key-read-times-out") /\ KeyRead("failed")

(* At app start, on focus, or after a reply (FR-040). A failed read changes nothing. *)
BalanceRead ==
  /\ ai = "free" /\ fc \in {"Connected", "Low", "OutOfCredits"} /\ HasKey
  /\ call' = "none"
  /\ UNCHANGED <<back, key, ai, account, signIns, chat, offer>>
  /\ IF key = "stale"
     THEN fc' = "OtherDevice" /\ NoFire /\ cause' = [code |-> "401", read |-> "none"]
     ELSE LET b == account.band
              to == IF b = "empty" THEN "OutOfCredits"
                    ELSE IF (fc = "OutOfCredits" /\ On("a-balance-read-keeps-out-of-credits"))
                            \/ b = "plenty" THEN fc
                    ELSE "Low"
          IN /\ fc' = to
             /\ cause' = IF to = fc THEN Quiet ELSE NoCause
             /\ IF b = "empty" THEN Fire("exhausted", marks, fired)
                ELSE IF to = "Low" THEN Fire("low", marks, fired)
                ELSE NoFire

(* A balance read, key read or reply that started before the key moved lands after
   the 401 and shows credits. Desktop stays on "Signed in on another device" until
   the athlete signs in, signs out, switches or deletes (CL-019). *)
LateAnswer ==
  /\ fc = "OtherDevice" /\ ai = "free" /\ HasKey /\ account.grant = "active"
  /\ call' = "none" /\ cause' = NoCause
  /\ UNCHANGED <<back, key, ai, account, signIns, chat, offer>>
  /\ IF On("other-device-waits-for-the-athlete")
     THEN UNCHANGED <<fc, marks, fired>>
     ELSE LET to == CASE account.band = "plenty" -> "Connected"
                      [] account.band = "empty" -> "OutOfCredits"
                      [] OTHER -> "Low"
          IN fc' = to /\ FireFor(to, marks, fired)

(* A balance read, key read or turn that used an earlier key answers 401 after this
   computer stored a new key. Desktop drops an answer for a key it no longer stores.
   The model lets it land whenever Free Coach holds the current key, which is more
   than can happen. *)
OldKeyAnswerLands ==
  /\ fc \in Steady /\ ai = "free" /\ key = "current"
  /\ UNCHANGED <<back, key, ai, account, signIns, offer>>
  /\ IF On("drop-an-old-key-answer")
     THEN call' = "none" /\ cause' = Quiet /\ UNCHANGED <<fc, chat, marks, fired>>
     ELSE ToOtherDevice("401")

(* ---- the four existing lanes ---- *)

OwnAiReplies ==
  /\ ai = "other" /\ chat.waiting > 0 /\ ~chat.held /\ ~offer
  /\ chat' = [chat EXCEPT !.waiting = @ - 1]
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, signIns, marks, fired, offer>>

(* The OpenRouter lane has no credits, and the shared free-model offer shows. *)
OwnAiOffersTheFreeModel ==
  /\ ai = "other" /\ chat.waiting > 0 /\ ~chat.held /\ ~offer
  /\ offer' = TRUE
  /\ call' = "none" /\ cause' = Quiet
  /\ UNCHANGED <<fc, back, key, ai, account, signIns, chat, marks, fired>>

Next ==
  \/ AthleteWrites \/ AthleteStartsSignIn \/ AthleteClicksGoogleAgain \/ SignInStops
  \/ SignInTimesOut \/ EraseTimesOut \/ KeyReadTimesOut
  \/ AthleteLeavesPaused \/ AthleteConnectsOwnAi
  \/ AthleteStartsSwitch \/ NewLaneConnects \/ SwitchStops \/ AthleteSignsOut
  \/ AthleteConfirmsDelete \/ AthleteRetries \/ AthleteDiscards \/ AthleteAnswersTheOffer
  \/ Granted \/ Rotated \/ NoCredits \/ GrantsPaused \/ SignInFails \/ SignInAnswerLost
  \/ Erased \/ EraseFails \/ EraseAnswerLost \/ EraseKeyRefused
  \/ EraseSignInDone \/ EraseSignInStops
  \/ SecondComputerTakesTheKey \/ SecondComputerSpends \/ SecondComputerDeletes
  \/ SendTurn \/ ReplyArrives \/ TurnRefused \/ KeyReadAnswers \/ BalanceRead \/ LateAnswer
  \/ OldKeyAnswerLands
  \/ OwnAiReplies \/ OwnAiOffersTheFreeModel

(* Fair: what Desktop does by itself, its own timeouts, and a Free Coach or
   own-lane reply that ends (verify-desktop-chat proves EveryReplyEnds). Not
   fair: the athlete, Google, the Credits service, OpenRouter's choice of
   answer, and the second computer. *)
Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(SendTurn) /\ WF_vars(ReplyArrives \/ TurnRefused)
  /\ WF_vars(OwnAiReplies \/ OwnAiOffersTheFreeModel)
  /\ WF_vars(SignInTimesOut) /\ WF_vars(EraseTimesOut) /\ WF_vars(KeyReadTimesOut)

(* ---- model sanity ---- *)

TypeOK ==
  /\ fc \in FcStates
  /\ back \in [state : FcStates, hadKey : BOOLEAN]
  /\ key \in {"none", "current", "stale"}
  /\ ai \in {"none", "free", "other"}
  /\ account \in [grant : {"none", "active", "erased"}, band : Bands]
  /\ signIns \in 0..2
  /\ chat \in [left : 0..Msgs, waiting : 0..Msgs, sending : 0..1, held : BOOLEAN]
  /\ marks \subseteq Events
  /\ fired \in [Events -> 0..2]
  /\ offer \in BOOLEAN
  /\ call \in {"none", "catalog", "grant", "erase", "chat"}
  /\ cause \in [code : Codes, read : Reads]

Consistent ==
  /\ account.grant = "none" => key = "none"
  /\ account.grant = "erased" => key # "current"
  /\ fc \in Working => HasKey
  /\ fc \in Steady => ai = "free"
  /\ fc \in {"SignedOut", "Paused"} => ai # "free"
  /\ ai = "other" => key = "none"   \* why a kept lane stores no key (CL-009, CL-010)
  /\ (signIns > 0) = (fc \in {"SigningIn", "GoogleForErase"})
  /\ fc = "OutOfCredits" /\ HasKey => account.band \in {"thin", "empty"}   \* why CL-004 holds
  /\ chat.left + chat.waiting + chat.sending <= Msgs

(* ---- the rules of spec 005, C-010 ---- *)

(* 1. No Free Coach key on this computer after sign out, a finished switch, or erased. *)
NoKeyAfterLeaving == fc = "SignedOut" => key = "none"

(* 2. Erase never removes the key before the Credits service answers erased. *)
EraseKeepsTheKeyUntilErased ==
  [][(fc \in Deleting \/ fc' \in Deleting) /\ HasKey /\ key' = "none"
       => fc' = "SignedOut" /\ account'.grant = "erased"]_vars

(* 3. free_credits_low and free_credits_exhausted each fire at most once per grant. *)
EachEventOncePerGrant == \A e \in Events : fired[e] <= 1

(* 4. The shared free-model offer never shows while Free Coach is the AI. *)
NoOfferForFreeCoach == offer => ai # "free"

(* 5. At most one sign-in runs at a time, counting the Google step of a delete. *)
OneSignInAtATime == signIns <= 1

(* 6. A failed or canceled switch keeps Free Coach, with the key it had. *)
FailedSwitchKeepsFreeCoach ==
  [][fc = "Switching" /\ fc' # "Switching" /\ ai' # "other"
       => fc' = back.state /\ ai' = "free" /\ (key' # "none") = back.hadKey]_vars

(* 7. A 403 never leads to "Signed in on another device". *)
No403MeansAnotherDevice ==
  [][fc' = "OtherDevice" /\ fc # "OtherDevice"
       => cause'.code \notin {"403-limit", "403-other"}]_vars

(* 8. Out of credits never starts from a 402 or a 403 unless the key read is thin. *)
OutOfCreditsNeedsAThinRead ==
  [][fc' = "OutOfCredits" /\ fc # "OutOfCredits"
       /\ cause'.code \in {"402", "403-limit", "403-other"}
       => cause'.read = "thin" /\ account'.band \in {"thin", "empty"}]_vars

(* 9. No chat message goes to the Credits service. *)
NoChatToCredits == call # "chat"

(* CL-005: a sign-in that ends with a current key at or below the FR-048 line, or
   with a rotated answer there while no other lane is selected, is out of credits
   with that key. *)
NoWorkingAtTheLineAfterSignIn ==
  [][fc = "SigningIn" /\ fc' # "SigningIn" /\ account'.band \in {"thin", "empty"}
       /\ (key' = "current" \/ (cause'.code = "rotated" /\ ai # "other"))
       => fc' = "OutOfCredits" /\ key' = "current"]_vars

(* CL-004: out of credits never goes back to Connected or Low by itself. *)
OutOfCreditsStaysOut == [][fc = "OutOfCredits" => fc' \notin Working]_vars

(* D-018, CL-009 and CL-010: a noCredits answer, or a rotated answer at or below
   the FR-048 line while another lane is selected, stores no key. Another lane that
   is selected stays selected, the sign-in goes back to Before, and no event fires;
   otherwise noCredits makes Free Coach the AI, out of credits. *)
SignInKeepsTheSelectedLane ==
  [][fc = "SigningIn"
     /\ \/ cause'.code = "noCredits"
        \/ cause'.code = "rotated" /\ ai = "other" /\ account.band \in {"thin", "empty"}
     => /\ key' = "none"
        /\ IF ai = "other" THEN fc' = back.state /\ ai' = "other" /\ UNCHANGED <<marks, fired>>
           ELSE fc' = "OutOfCredits" /\ ai' = "free"]_vars

(* CL-014: after erased, another lane that is selected stays selected; only a
   selected Free Coach is cleared. *)
ErasedKeepsAnotherLane ==
  [][fc' = "SignedOut" /\ fc \in Deleting
       => ai' = IF ai = "free" THEN "none" ELSE ai]_vars

(* "Signed in on another device" never shows while this computer stores the account's
   current key: an answer for an earlier key is dropped. *)
OtherDeviceHasNoWorkingKey == fc = "OtherDevice" => key # "current"

(* CL-019: "Signed in on another device" ends only by a sign-in, sign out, a switch
   or a delete. *)
OtherDeviceWaitsForTheAthlete ==
  [][fc = "OtherDevice"
       => fc' \in {"OtherDevice", "SigningIn", "Switching", "SignedOut", "EraseWithKey", "GoogleForErase"}]_vars

(* ---- what must happen in the end ---- *)

(* The AI works: Free Coach can reply, or the athlete's own lane answers. *)
AiWorks ==
  \/ ai = "other" /\ ~offer
  \/ ai = "free" /\ fc \in Working /\ key = "current" /\ account.band \in {"plenty", "low"}

(* A waiting message goes by itself once an AI works and no failed reply holds
   the queue (B1, FR-045). *)
WaitingGoes == <>[](AiWorks /\ ~chat.held) => []<>(chat.waiting = 0)

(* A sign-in and a delete always end, also when nobody answers. *)
FlowsEnd == (fc \in {"SigningIn"} \cup Deleting) ~> (fc \notin {"SigningIn"} \cup Deleting)

(* ---- for drawing only ---- *)

(* FreeCoachChart.cfg draws the statechart with this VIEW. TLC explores one state
   for each value, so that config checks no rule. The value keeps what decides
   which Free Coach step can come next; with Msgs = 3 the drawing has the same
   Free Coach steps as the full model (see ../SKILL.md). Which other AI is
   selected matters only in a sign-in and the states it starts from (CL-009, CL-010),
   and a waiting message matters only when no other AI is selected. *)
ChartView ==
  <<fc, back.state, key,
    IF ai = "free" \/ fc \in {"SignedOut", "Paused", "SigningIn"} THEN ai ELSE "none",
    account.band, account.grant = "none",
    chat.waiting > 0 /\ ai # "other", chat.sending, cause.read = "pending">>

=============================================================================
