---
target_workspace: enduragent-desktop
ui_change: true
stateful_arch: true
---

# Feature Specification: Desktop Google Free Coach and Buy Credits stub (M2)

**Feature Branch**: `docs/google-free-coach-m2-spec`

**Created**: 2026-12-15

**Status**: Draft. No product code is written yet.

**Input**: ADR-0098, "Optional Enduragent Desktop account via Google Sign-In with minted ZDR starter credits and a Buy Credits demand-validation stub". ADR-0098 and the ADRs that it changes (ADR-0090, ADR-0091 and ADR-0095) are maintainer notes outside this repository. The [Decisions](#decisions) table lists what ADR-0098 decided. Behavior numbers B1 to B10 are also from ADR-0098.

**Milestone**: M2 of ADR-0098, the Desktop app part. M1 is the backend part in the `enduragent-backend` repository. It is out of scope here (see [Out of scope](#out-of-scope-for-this-milestone)).

**Baseline**: commit `fd1ca4dc5` on `main`.

## Goal

A cyclist who opens Enduragent Desktop for the first time can click **Continue with Google (Free Coach)** and start coaching with 50 free credits. The cyclist needs no OpenRouter account, no API key and no setup words that they do not know.

Desktop gets one OpenRouter key from the Enduragent Credits service (`credits.enduragent.icu`) after a Google sign-in. Desktop then sends every coach turn straight to OpenRouter. Chats and training data never go through an Enduragent server.

When the credits get low or run out, Desktop shows **Buy credits**. Credit packs do not exist yet. The button records an anonymous click and tells the athlete how to connect their own AI. The four lanes that exist today (OpenRouter, ChatGPT, Claude Code and an API key) keep working as they do now.

## Decisions

D-001 to D-012 are from ADR-0098. *(Assumed)* marks a default that the maintainer can still change.

| Decision | What it says | Where in this spec |
| --- | --- | --- |
| D-001 | Each Google account gets one starter grant of `$0.50`, shown as 50 credits (100 credits = `$1`). It never resets, and a reinstall does not give a second one. | FR-012, FR-020. M1 owns the grant. |
| D-002 | New starter grants stop for the month when they reach `$50`, or when the operator turns them off. Athletes who already have a key keep it. | Owned by M1. Desktop shows the paused state (FR-016, User Story 5). |
| D-003 | The Credits service sets the Free Coach model. Desktop shows no model picker for Free Coach. | FR-022, FR-023. |
| D-004 | Each minted key has a dedicated guardrail on OpenRouter. Desktop also asks OpenRouter for zero data retention, no data collection, and the lowest price. | FR-021. M1 owns the guardrail. |
| D-005 | Desktop calls OpenRouter directly for chat and for the balance. Chats and training data never touch Enduragent servers. | FR-030 to FR-034. |
| D-006 | Google Sign-In only, through Desktop's loopback PKCE sign-in on `127.0.0.1` with scope `openid email`. The Credits service exchanges the code and stores only hashes. | FR-010 to FR-015. |
| D-007 | A sign-in on a reinstalled or second computer moves the balance to a new key and stops the old key. One computer per Google account at a time. | FR-017, User Story 3. |
| D-008 | **Delete Enduragent account** calls the Credits service erase first. Sign out and Switch AI clear only the key on this computer. | FR-060 to FR-068. |
| D-009 | The existing Credits service is extended. There is no new server. | Owned by M1. Out of scope here. |
| D-010 | The AI picker always shows **Continue with Google (Free Coach)** first, with the subtitle "50 free credits included". The other lanes sit under **Or use your own AI**. | FR-001 to FR-006. |
| D-011 | Settings always shows whole credits. Chat shows a notice only when 10 credits or fewer are left, and when no credits are left. | FR-040 to FR-047. |
| D-012 | **Buy credits** records an anonymous `buy_credits_clicked` event and shows an honest message with **Choose another AI**. Five new events and the provider value `enduragent-free`. | FR-050 to FR-055, FR-070 to FR-076. |
| D-013 | The out-of-credits surface (B3) is a notice in Chat's single notice place, with **Buy credits** and **Choose another AI**. It is not a separate card in the conversation. *(Assumed)* | FR-043. |
| D-014 | Connecting another AI clears the Free Coach key only after the new AI connects. A canceled or failed switch keeps Free Coach. *(Assumed)* | FR-065. |
| D-015 | Desktop resets the "low" and "out of credits" event markers only when a sign-in returns a new grant (`granted`). A rotation keeps them. *(Assumed)* | FR-046. |
| D-016 | The Buy credits message is one sentence: "Credit packs aren't ready yet, so connect your own AI to keep coaching." This differs from ADR-0098's two-sentence text. The maintainer's UI copy rule allows two sentences only for destructive or safety-critical confirmations. The coordinator approved this change for the maintainer during the spec review. | FR-052. |
| D-017 | This spec changes the notice order of spec 004 FR-026, which says that nothing else uses the notice place. Free Coach adds four notices to that order. | FR-047. |
| D-018 | A `noCredits` answer keeps Free Coach as the selected AI with no key, in the out-of-credits state. Messages wait until the athlete picks another AI or signs in again. *(Assumed)* | FR-013. |
| D-019 | Desktop and iPhone keys share one OpenRouter account, so a `402` can also mean that Enduragent's account is empty. On a Free Coach `402` or key-limit `403`, Desktop reads the key's `limit_remaining` first, in whole credits (FR-041). OpenRouter also answers `402` when a key has a little left but less than one reply may cost. So 2 credits or fewer means out of credits. More than 2, or a failed read, shows "Free Coach is unavailable right now" (M1 key table). That reply is a failed reply under spec 004 FR-004, second case, not a waiting message. The plan derives the threshold from the cost of the selected model's largest reply. So it stays correct when the model or price changes. 2 credits is the default. *(Assumed)* | FR-048, User Story 4. |
| D-020 | A Google sign-in that gets `429 rate_limited` or `503 unavailable` keeps the state and key that Desktop had before it started. Desktop shows today's "not finished" line with a short reason (M1 FR-019a, FR-006). `401 google_auth_failed` now means only a bad code or token. *(Assumed)* | FR-016a, User Story 3. |

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Start coaching with Google and no setup (Priority: P1)

A new athlete opens Desktop. The first AI choice is **Continue with Google (Free Coach)** with "50 free credits included" under it. The athlete clicks it and signs in with Google in the browser. Desktop comes back with Free Coach connected, and the Coach answers. This is B1 and B6.

**Why this priority**: Athletes leave during setup because they do not know what OpenRouter is. This story removes that step.

**Independent Test**: Start Desktop with no AI and a fake Credits service. Click **Continue with Google (Free Coach)** and finish the fake Google sign-in. Send a message. Check that the reply comes from the Free Coach model through OpenRouter.

**Acceptance Scenarios**:

1. **Given** a first run, with or without Claude Code, **When** the Setup card shows its AI choice, **Then** Free Coach is first (B6). Its subtitle is "50 free credits included". OpenRouter, ChatGPT, Claude Code (when found) and API key are under **Or use your own AI**.
2. **Given** the AI choice, **When** the athlete reads the Free Coach button, **Then** it names no OpenRouter, DeepSeek, model, API or key (D-010).
3. **Given** the athlete clicked the button, **When** Google sign-in finishes, **Then** Desktop shows Free Coach as connected. The key stays on this computer only (FR-020).
4. **Given** a message waits because no AI was connected, **When** Free Coach connects, **Then** the message goes to OpenRouter by itself (B1).
5. **Given** Free Coach is connected, **When** the Coach replies, **Then** no request with chat text or training data goes to `credits.enduragent.icu` (D-005).
6. **Given** the athlete presses Cancel in Desktop, **When** the sign-in stops, **Then** the AI choice shows again with no error. The athlete can pick any lane. A timeout or a Google cancel shows the "not finished" line (FR-015).

---

### User Story 2 - See credits and keep coaching (Priority: P1)

A signed-in athlete sees their credits in Settings. Chat stays clean while more than 10 credits are left. At 10 credits or fewer, one notice shows above the text box with **Buy credits**. This is B7 and B8.

**Why this priority**: The athlete must know how much coaching is left, and the operator needs athletes to reach **Buy credits** to measure demand.

**Independent Test**: Use a fake OpenRouter balance of 42, then 8, then 0 credits. Open Settings and Chat after each change and check what each shows.

**Acceptance Scenarios**:

1. **Given** 42 credits are left, **When** the athlete opens Settings, **Then** the Free Coach row shows "42 credits left" (B7). It also has **Buy credits**, **Switch AI**, **Sign out** and **Delete Enduragent account**.
2. **Given** 42 credits are left, **When** the athlete opens Chat, **Then** Chat shows no credit notice (B7).
3. **Given** 11 credits are left, **When** a reply brings the balance to 8, **Then** Chat shows one low-credits notice with **Buy credits** (B8).
4. **Given** the low-credits notice showed once, **When** Desktop reads the balance again, **Then** `free_credits_low` does not fire again for this grant (B8).
5. **Given** the balance is `$0.087`, **When** Desktop shows it, **Then** it shows "8 credits left". Desktop rounds down and never shows dollars.

---

### User Story 3 - Sign in again after a reinstall or on a second computer (Priority: P1)

An athlete who used Free Coach before signs in on a reinstalled or second computer. They keep the credits they had. The first computer stops working with Free Coach and tells the athlete why on its next turn. This is B2.

**Why this priority**: Without this, a reinstall either loses the credits or lets two computers spend one balance.

**Independent Test**: Sign in on computer A with a fake Credits service. Sign in on computer B with the same fake Google account. Send a message on A and check the notice. Check B's balance.

**Acceptance Scenarios**:

1. **Given** the Google account has 32 credits left, **When** the athlete signs in on computer B, **Then** B shows Free Coach connected with 32 credits.
2. **Given** computer A still holds the old key, **When** the athlete sends a message on A, **Then** the message waits (B2). Chat shows "Signed in on another device" with **Sign in again**.
3. **Given** that notice on A, **When** the athlete signs in again on A, **Then** A connects with the remaining balance. The waiting message goes by itself. Computer B then gets the same notice on its next turn.
4. **Given** the account already moved its key 5 times this UTC day, **When** the athlete signs in again, **Then** the Credits service answers `429` (D-020). Desktop keeps its current state and key, and shows the "not finished" line with the reason.

---

### User Story 4 - Run out of credits (Priority: P1)

The free credits run out. Chat tells the athlete in one notice, with **Buy credits** and **Choose another AI**. Chat history and the Plan stay. This is B3.

**Why this priority**: The athlete must not lose their chat or Plan, and must see a clear way to keep coaching.

**Independent Test**: Set the fake balance to 0 and send a message. Also return OpenRouter `402` for a turn. Also sign in with an account that the fake Credits service answers with `noCredits`.

**Acceptance Scenarios**:

1. **Given** the balance reads 0 credits, **When** the athlete opens Chat, **Then** the out-of-credits notice shows with **Buy credits** and **Choose another AI** (B3).
2. **Given** a `402` and a key read of 2 credits or fewer, **When** Desktop handles it, **Then** the out-of-credits notice shows and the message waits (D-019). Desktop does not show the OpenRouter "Add credits" notice. It does not show the shared free-model offer (FR-044).
3. **Given** a Google account with no credits left, **When** the Credits service answers `noCredits`, **Then** Desktop stores no key (B3). It shows the out-of-credits state with **Buy credits** and **Choose another AI**.
4. **Given** credits ran out, **When** the athlete connects another lane through **Choose another AI**, **Then** the waiting message goes to the new AI. The chat history and Plan do not change.
5. **Given** credits ran out, **When** the balance is read many times, **Then** `free_credits_exhausted` fires once for this grant (B3).
6. **Given** a `402` and a key read of 30 credits or a failed read, **When** Desktop handles the failure, **Then** the reply fails (D-019). Chat shows "Free Coach is unavailable right now" with **Retry**, **Discard** and **Choose another AI**. No out-of-credits notice shows, and `free_credits_exhausted` does not fire.

---

### User Story 5 - Free credits are paused for new accounts (Priority: P2)

The monthly limit for new free grants is reached, or the operator turned new grants off. A new athlete who picks Free Coach gets a short message that points to **Or use your own AI**. Athletes who already have Free Coach keep working. This is B4.

**Why this priority**: It happens only when the monthly limit is reached, but then every new athlete sees it.

**Independent Test**: Make the fake Credits service answer `503 grants_paused` to a sign-in, and `freeGrants: "paused"` from the catalog. Check both surfaces.

**Acceptance Scenarios**:

1. **Given** the catalog says new grants are paused, **When** the AI choice shows, **Then** the Free Coach button stays first (B4). It says that free credits are paused this month. The athlete can still sign in, because an account that has credits still works.
2. **Given** grants are paused, **When** a new account gets `503 grants_paused`, **Then** Desktop shows "Free credits are paused this month" (B4). It opens **Or use your own AI**, stores no key and emits `free_grants_paused_shown`.
3. **Given** an athlete already signed in with Free Coach, **When** grants pause, **Then** their Chat and Settings work as before (B4).

---

### User Story 6 - Press Buy credits (Priority: P1)

A Free Coach athlete presses **Buy credits** in Settings, in the low-credits notice or in the out-of-credits notice. Desktop records the click and shows an honest message that credit packs do not exist yet, with **Choose another AI**. This is B9.

**Why this priority**: This click count is how the operator learns whether athletes would pay for Desktop credits.

**Independent Test**: Press **Buy credits** in each of the three places with usage data on, then with usage data off. Check the event and the message.

**Acceptance Scenarios**:

1. **Given** usage data is on, **When** the athlete presses **Buy credits** in Settings, **Then** Desktop sends `buy_credits_clicked` with `placement: "settings"` (B9). It shows the unavailable message with **Choose another AI**.
2. **Given** the same press in the low-credits notice or the out-of-credits notice, **When** Desktop sends the event, **Then** `placement` is `low_credits_notice` or `exhausted_card`.
3. **Given** usage data is off, **When** the athlete presses **Buy credits**, **Then** Desktop sends no event and shows the same message.
4. **Given** the message shows, **When** the athlete presses **Choose another AI**, **Then** the AI choice opens on **Or use your own AI** in one click.
5. **Given** any press of **Buy credits**, **When** Desktop handles it, **Then** no payment page, no web page and no price question opens (D-012).

---

### User Story 7 - Sign out or switch AI and keep the credits (Priority: P2)

A Free Coach athlete signs out, or switches to OpenRouter, ChatGPT, Claude Code or an API key. Desktop removes the Free Coach key from this computer only. The credits stay with the Google account for a later sign-in. This is B10.

**Why this priority**: Athletes who move to their own AI must not lose credits by accident or need a server call to switch.

**Independent Test**: Sign in with 30 credits. Switch to an API key. Check that the Free Coach key is gone from this computer and that the fake Credits service got no call. Sign in with Google again and check the 30 credits.

**Acceptance Scenarios**:

1. **Given** Free Coach is connected, **When** the athlete presses **Sign out**, **Then** Desktop removes the key from this computer (B10). It makes no call to the Credits service.
2. **Given** Free Coach is connected, **When** the athlete connects another lane through **Switch AI**, **Then** Desktop removes the Free Coach key (D-014). It does this after the new lane connects.
3. **Given** the switch to another lane failed or was canceled, **When** the athlete comes back, **Then** Free Coach is still connected.
4. **Given** the athlete signed out with 30 credits, **When** they sign in with the same Google account later, **Then** Free Coach shows 30 credits.

---

### User Story 8 - Delete the Enduragent account (Priority: P1)

An athlete presses **Delete Enduragent account** and confirms. Desktop asks the Credits service to erase the account first. Only after that succeeds does Desktop remove the key from this computer. The chats and Plan on this computer stay. This is B5.

**Why this priority**: An athlete must be able to remove the only record that Enduragent keeps about them.

**Independent Test**: Sign in, then delete the account with a fake Credits service. Check the order of calls, the key on this computer, and the event. Repeat with the fake service offline.

**Acceptance Scenarios**:

1. **Given** Free Coach is connected, **When** the athlete confirms **Delete Enduragent account**, **Then** Desktop calls erase with the key first. After the service answers `erased`, Desktop removes the key and emits `enduragent_account_erased` (B5).
2. **Given** the erase call fails or the computer is offline, **When** no `erased` answer comes, **Then** Desktop keeps the key (FR-063). It shows that the account was not deleted, with **Try again**.
3. **Given** the key moved to another computer, **When** erase with the key answers `401`, **Then** Desktop asks the athlete to sign in with Google (FR-064). It erases with that sign-in.
4. **Given** the account is deleted, **When** the same Google account signs in within 24 months, **Then** it gets no new free credits (B5). The out-of-credits state shows.
5. **Given** the account is deleted, **When** the athlete opens Chat, Plan or Calendar, **Then** the chat history and Plan on this computer are unchanged.

---

### User Story 9 - The four existing lanes stay the same (Priority: P1)

Athletes who use OpenRouter, ChatGPT, Claude Code or an API key keep their setup. Each lane moves under **Or use your own AI** in the first-run choice, and its connect flow and behavior do not change.

**Why this priority**: These athletes already have a working Coach. A regression here breaks a working product.

**Independent Test**: Run the existing onboarding, Settings and Chat tests for each lane. Add one test for each lane that connects it from **Or use your own AI** and sends one message.

**Acceptance Scenarios**:

1. **Given** an athlete who uses one of the four lanes, **When** they update Desktop, **Then** their lane, model and key still work. Nothing asks them to choose again.
2. **Given** the first-run AI choice, **When** the athlete picks OpenRouter under **Or use your own AI**, **Then** its sign-in works as today. Its credit check and free-model offer also work as today.
3. **Given** the same, **When** the athlete picks ChatGPT, Claude Code or API key, **Then** each connects as today.
4. **Given** an OpenRouter-lane turn, **When** Desktop builds the request, **Then** it sends no new provider preferences (FR-021 applies to Free Coach only).

### Edge Cases

Each rule below is *(Assumed)* unless it names a decision or a behavior.

- **Browser does not open:** the sign-in stops, as the OpenRouter sign-in does today. Desktop shows that sign-in was not finished in the browser, and the athlete can try again.
- **Two clicks on Continue with Google:** only one sign-in runs. The second click brings the waiting sign-in to the front.
- **Sign-in fails at the Credits service** with `google_auth_failed` (a bad code or token) or `invalid_request`: Desktop shows one short failure line with **Try again**. The athlete can pick another lane, and Desktop stores nothing.
- **Sign-in gets `429` or `503`:** Desktop keeps its state and shows the "not finished" line with a reason (FR-016a).
- **Google says the email is not verified:** the Credits service answers `google_auth_failed`, and Desktop shows the same failure line.
- **Catalog not reachable before sign-in:** the button still shows. Its subtitle uses the last catalog read, or "50 free credits included" if Desktop never read one.
- **Balance read gets `401`:** Free Coach moves to "Signed in on another device" before any turn is sent (FR-019).
- **Balance read fails** (network or OpenRouter down): Settings shows the last known balance with a "not updated" hint. No low or out-of-credits notice starts or ends because of a failed read.
- **Balance read and a reply at the same moment:** the lower of the two balances wins until the next read. The reply's balance is the last balance minus the reply cost that OpenRouter reports.
- **Key refused with `401`:** Desktop treats it as "Signed in on another device" (B2). The message waits, and the notice offers **Sign in again**. Desktop cannot tell a rotation from an erase on another computer, so it uses one notice for both.
- **`403` from OpenRouter:** a `403` for the key's own spend limit goes through the key read in FR-048. Any other `403`, such as a guardrail block, is a model failure (FR-024). It never shows "Signed in on another device".
- **Daily spend limit:** Free Coach turns count toward the existing daily spend limit, as other paid lanes do.
- **Telegram bot run by Desktop:** it uses Free Coach when Free Coach is the selected AI, with the same balance. Its replies start a balance read, like Chat replies. Telegram has no notice place. Out of credits, the bot answers "Your free credits are used up. Open Enduragent on your computer to choose another AI." When the key moved, it answers "Free Coach is signed in on another device. Open Enduragent on your computer to sign in again." When Free Coach is unavailable (FR-048), the bot gives its usual failed-reply answer.
- **Credential store reset** (the existing repair of the encrypted store): the Free Coach key is lost like every other key. Free Coach shows as signed out, and the account and its credits stay on the server.
- **Desktop has no "delete everything" action.** Account erase covers only the Enduragent account. The existing Delete history action stays separate.
- **Model changed by the operator:** Desktop reads the catalog when it starts with Free Coach as the AI. The next turn uses the catalog model. If the read fails, Desktop uses the last stored model.
- **Low and out of credits at the same time:** only the out-of-credits notice shows.

## Requirements *(mandatory)*

### Functional Requirements

**AI choice and sign-in**

- **FR-001**: Every first-run AI choice MUST show **Continue with Google (Free Coach)** first, with the subtitle "50 free credits included" (D-010, B6). This covers the Setup card's quick choice and the full AI picker, with or without Claude Code. FR-007 gives the one exception.
- **FR-002**: The Free Coach button and subtitle MUST NOT name OpenRouter, DeepSeek, a model, an API or a key (D-010).
- **FR-003**: The other lanes MUST show under the heading **Or use your own AI**, below Free Coach. The full AI picker keeps today's order. Claude Code is first, only when found, with its "Found on this computer" badge. OpenRouter, ChatGPT and the **API key instead** link follow. OpenRouter loses its "Recommended" badge *(Assumed)*. In the Setup card's quick choice, Free Coach is the one main button. OpenRouter and ChatGPT follow as outline buttons, then **More options** *(Assumed)*.
- **FR-004**: The Settings **Change** menu for the AI MUST offer Free Coach first. The other lanes follow in today's order *(Assumed)*.
- **FR-005**: An athlete who already has a working AI MUST NOT see a new first-run choice after the update.
- **FR-006**: The subtitle number MUST come from the catalog's `starterCredits` when Desktop read it. Otherwise it is 50 (D-001).
- **FR-007**: When the catalog says `freeGrants: "paused"`, the Free Coach subtitle MUST say "Free credits are paused this month" (B4). The button stays first and still signs in, because an account that already has credits keeps them.
- **FR-008**: Desktop MUST read the catalog at most once per app launch *(Assumed)*. It reads it only while an AI choice shows, or when it starts with Free Coach as the AI. FR-024 adds at most one more read for each model failure. An athlete who uses another lane and never opens an AI choice causes no catalog read.
- **FR-010**: Free Coach sign-in MUST use Desktop's existing loopback PKCE sign-in on `127.0.0.1` with scope `openid email` (D-006). Desktop holds only the public Google client ID.
- **FR-011**: After the browser returns, Desktop MUST send only `code`, `codeVerifier` and `redirectUri` to `POST /desktop/google-grant`. Desktop MUST NOT read, store or log the Google email, name, picture or ID token.
- **FR-012**: On `status: "granted"` or `status: "rotated"`, Desktop MUST store the key, select Free Coach with the returned model, show `remainingCredits`, and emit `provider_connected` with `provider: "enduragent-free"`.
- **FR-013**: On `status: "noCredits"`, Desktop MUST store no key (B3, B5). Free Coach stays the selected AI in the out-of-credits state (D-018). Chat shows the out-of-credits notice in place of the Setup card's AI choice, and Settings shows 0 credits.
- **FR-014**: Only one Free Coach sign-in MUST run at a time.
- **FR-015**: Cancel in Desktop MUST end the sign-in with no stored key and no error notice. A Google `access_denied` answer or the existing loopback sign-in timeout MUST end it with no stored key and today's "not finished" line with **Try again**. A sign-in that started from "Signed in on another device" or out of credits MUST go back to that state.
- **FR-016**: On `503 grants_paused`, Desktop MUST store no key, show the paused message, open **Or use your own AI**, and emit `free_grants_paused_shown` (B4). On `401 google_auth_failed` or `400 invalid_request`, Desktop MUST show one failure line with **Try again**.
- **FR-016a**: On `429 rate_limited` or `503 unavailable`, Desktop MUST keep the Free Coach state and key that it had before the sign-in started (D-020). It MUST show today's "not finished" line with **Try again** and a reason of at most 18 words. For `429` the reason is "Too many sign-ins, so try again later." For `503` it is "Free Coach can't be reached, so try again later." *(Assumed: one `429` text, because the answer does not say which limit was hit.)*
- **FR-017**: When OpenRouter refuses the key with `401`, the message MUST wait (B2, D-007). Chat MUST show "Signed in on another device" with **Sign in again**, which runs the same Google sign-in.
- **FR-018**: A `403` MUST NOT show "Signed in on another device". A `403` for the key's own spend limit (`limit_source: openrouter_key_limit`) MUST go through the check in FR-048. Any other `403` is a model failure for FR-024.
- **FR-019**: A balance read that gets `401` MUST move Free Coach to "Signed in on another device", with no turn sent.

**Key and model on this computer**

- **FR-020**: Desktop MUST store the Free Coach key in its encrypted credential store, in a new slot of its own. On macOS that store is sealed with a Keychain key. On Windows it uses the system's protected storage. The key MUST NOT be written to the settings file, the auth profile file, logs, traces or usage events.
- **FR-021**: Each Free Coach turn MUST go to OpenRouter with the provider preferences `zdr: true`, `data_collection: "deny"` and `sort: "price"` (D-004). Turns of the OpenRouter lane MUST NOT change.
- **FR-022**: Desktop MUST use the model that the Credits service returned at sign-in or in the latest catalog read. Desktop MUST NOT show a model picker for Free Coach (D-003).
- **FR-023**: Free Coach MUST NOT fall back to another model or to a shared free model.
- **FR-024**: For Free Coach, a model failure is a "model not found" or "no endpoints" `404`, a data-policy `404`, or a `403` without the key-limit source. On a model failure, Desktop MUST read the catalog again, once for that failure. If the model changed, the turn MUST retry once with the new model. Otherwise Chat MUST show a failed reply with **Retry** and no model picker.

**Privacy boundary**

- **FR-030**: Desktop MUST send coach turns and balance reads for Free Coach only to OpenRouter (D-005).
- **FR-031**: Desktop MUST call `credits.enduragent.icu` only for the catalog, the Google grant and the erase. These calls MUST NOT carry chat text, training data, the usage install ID or any usage event.
- **FR-032**: Usage events about Free Coach MUST NOT carry a Google identifier, an email, a key, a key digest or a balance.
- **FR-033**: `guides/privacy.md` MUST describe the optional Google account. It names what the Credits service stores (hashes only) and the 24-month erase record. It lists the catalog reads and when they happen (FR-008, FR-024). It says where the key lives and that chats go straight to OpenRouter. It MUST remove the sentence that says Enduragent has no account. Its Desktop events table MUST list the new events.
- **FR-034**: A public release that offers Free Coach MUST wait for the website privacy page update (see [Release dependencies](#release-dependencies-and-human-gates)).

**Balance and notices**

- **FR-040**: Desktop MUST read the balance from OpenRouter's key status (`limit_remaining`) at app start, on window focus and after each Free Coach reply. Focus reads MUST happen at most once a minute *(Assumed)*.
- **FR-041**: Desktop MUST show the balance as whole credits, rounded down, with `creditsPerUsd` from the Credits service. One credit is `$0.01` (`creditsPerUsd` 100, M1). It MUST NOT show dollars or a percentage (D-011). The rounding MUST be exact for whole cents: `$0.29` shows 29 credits, and `$0.087` shows 8.
- **FR-042**: Chat MUST show the low-credits notice when 1 to 10 credits are left (D-011, B8). Chat MUST show no credit notice when more than 10 are left (B7).
- **FR-043**: Chat MUST show the out-of-credits notice when 0 credits are left (D-011, D-013, B3). It MUST also show it when a Free Coach turn fails with `402` or a key-limit `403` and the check in FR-048 confirms it. The notice has **Buy credits** and **Choose another AI**. At a known 0 balance, a new message waits and Desktop sends no request.
- **FR-044**: A Free Coach `402` MUST NOT show the OpenRouter "Add credits" notice. Free Coach MUST NOT reach the shared free-model offer or its free route (D-004, D-005).
- **FR-045**: Messages that wait because of a Free Coach credit or key problem MUST go by themselves when an AI works again. This follows the existing waiting rules. The unavailable reply in FR-048 is a failed reply, so later messages wait until the athlete picks Retry or Discard.
- **FR-046**: `free_credits_low` and `free_credits_exhausted` MUST each fire at most once per grant on this computer. A `granted` answer resets both markers. A `rotated` answer and a sign-out keep them (D-015).
- **FR-048**: On a Free Coach `402` or key-limit `403`, Desktop MUST read `limit_remaining` before it picks a notice (D-019). Desktop counts it in whole credits, as FR-041 says. At 2 credits or fewer, the out-of-credits notice shows *(Assumed: one reply can reserve up to about 1 credit)*. The plan derives this threshold from the selected model's price (D-019). The notice text MUST stay true at that threshold, such as with 1 or 2 credits left. An example is "Not enough free credits left for a reply". Above 2 credits, or when the read fails, the reply fails. Chat then shows "Free Coach is unavailable right now" with **Retry**, **Discard** and **Choose another AI**. `coach_reply_finished` reports the failure with the existing `billing` kind, and `free_credits_exhausted` does not fire.
- **FR-047**: The notice order MUST be (D-017):
  1. AI key problem, which now includes Free Coach out of credits first and then "Signed in on another device".
  2. Daily spend limit.
  3. Retry or Discard, which includes "Free Coach is unavailable right now" with its extra **Choose another AI** button.
  4. Free model (OpenRouter lane only).
  5. Free Coach low credits.
  6. Still connecting.

**Buy credits**

- **FR-050**: **Buy credits** MUST show in the Settings Free Coach row, in the low-credits notice and in the out-of-credits notice (D-012).
- **FR-051**: Each press MUST emit `buy_credits_clicked` with `placement` set to `settings`, `low_credits_notice` or `exhausted_card`, when usage data is on (B9).
- **FR-052**: Each press MUST show the unavailable message in place, with **Choose another AI** (B9). The English text is "Credit packs aren't ready yet, so connect your own AI to keep coaching." (D-016).
- **FR-053**: **Choose another AI** MUST open the AI choice on **Or use your own AI**.
- **FR-054**: **Buy credits** MUST NOT open a payment page, a web page or a price question (D-012).
- **FR-055**: The click event MUST NOT be linked to the Google account. It carries only the usual anonymous fields and `placement`.

**Settings**

- **FR-056**: While Free Coach is the AI, Settings MUST show its row with the whole credits left (B7). The row has **Buy credits**, **Switch AI**, **Sign out** and **Delete Enduragent account**.

**Sign out, switch and delete**

- **FR-060**: **Sign out** MUST remove the Free Coach key and its stored model from this computer and make no Credits service call (D-008, B10).
- **FR-061**: **Delete Enduragent account** MUST ask for confirmation. The confirmation text is at most 2 sentences and 160 characters.
- **FR-062**: After confirmation, Desktop MUST call `POST /desktop/erase` with the stored key before it changes anything on this computer (D-008, B5).
- **FR-063**: Desktop MUST remove the key only after the answer `erased`. On any other answer or no answer, Desktop MUST keep the key and show that the account was not deleted, with **Try again**.
- **FR-064**: When erase with the key answers `401`, or no key is stored, Desktop MUST erase through a fresh Google sign-in (D-008). It sends `code`, `codeVerifier` and `redirectUri` to erase.
- **FR-065**: Connecting another lane while Free Coach is the AI MUST remove the Free Coach key only after the new lane connects (D-014, B10).
- **FR-066**: After `erased`, Desktop MUST emit `enduragent_account_erased` and show the AI choice. The chat history, Plan and other settings MUST stay.
- **FR-067**: When no Free Coach key is stored but this computer used Free Coach before, Settings › Privacy MUST offer **Delete Enduragent account** *(Assumed)*. It works as FR-064 says.
- **FR-068**: Sign out, switch and erase MUST also clear the cached balance and the "Signed in on another device" state.

**Usage events (ADR-0091)**

- **FR-070**: The provider value `enduragent-free` MUST be valid in `provider_connected` and `coach_reply_finished`.
- **FR-071**: The catalog MUST add `free_credits_low`, `free_credits_exhausted`, `free_grants_paused_shown` and `enduragent_account_erased` with no properties, and `buy_credits_clicked` with only `placement` (D-012). All five MUST be in `USAGE_EVENT_SURFACE_ONLY` as `desktop`.
- **FR-072**: `free_credits_low` and `free_credits_exhausted` MUST be app events, because a balance read starts them on any page. `buy_credits_clicked`, `free_grants_paused_shown` and `enduragent_account_erased` MUST be listed on the pages where their buttons show: Chat and Settings *(Assumed)*.
- **FR-073**: `free_grants_paused_shown` MUST fire at most once per app launch *(Assumed)*.
- **FR-074**: All new events MUST obey the existing usage data switch, `ENDURAGENT_TELEMETRY` and `DO_NOT_TRACK`, and MUST be off on CI.
- **FR-075**: The privacy test that refuses forbidden fields MUST cover every new event.
- **FR-076**: The usage page test MUST still pass for every view in `apps/desktop-renderer/src/app/views.ts`. This feature adds no page.
- **FR-077**: A sign-in that ends with `401`, `400`, `429` or `503` MUST send no usage event. `provider_connected` fires only on `granted` or `rotated`.

**Copy and languages**

- **FR-080**: New helper copy MUST be one sentence of at most 18 words, in plain words. Optional details go in an `ⓘ` tooltip.
- **FR-081**: The English catalog MUST be final and checked in the running app before Desktop translates the 16 other catalogs.

### Key Entities

- **Free Coach key**: the OpenRouter key that the Credits service gave this computer. It is a secret in the encrypted credential store.
- **Free Coach record**: non-secret local state. It holds the model, `creditsPerUsd`, the last balance and its read time, the low and out-of-credits event markers, and "used Free Coach before".
- **Free Coach state**: signed out, signing in, connected, low, out of credits, signed in on another device, paused, deleting. See the [state machine](#free-coach-state-machine).
- **Catalog**: the Credits service answer with `model`, `creditsPerUsd`, `starterCredits` and `freeGrants`.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A new athlete gets a Free Coach reply in 3 clicks or fewer in Desktop after first launch. The Google sign-in in the browser is extra.
- **SC-002**: In a network capture of the full E2E run, 0 requests to `credits.enduragent.icu` carry chat text, training data, an install ID or an event.
- **SC-003**: After sign out, switch or erase, the Desktop data folder and the credential store hold 0 copies of the Free Coach key.
- **SC-004**: In automated tests, a failed or offline erase removes the key 0 times.
- **SC-005**: Over 20 balance reads around the 10-credit and 0-credit lines, `free_credits_low` and `free_credits_exhausted` each fire exactly once.
- **SC-006**: All 5 new events and the new provider value reach the usage events service and are accepted, in one end-to-end check against `usage-events`.
- **SC-007**: Every existing onboarding, Settings and Chat test for the four lanes passes unchanged. Each lane has one new test that connects it from **Or use your own AI**.
- **SC-008**: The design check finds 0 real P0 or P1 differences and 0 WCAG AA contrast failures that are not fixed.
- **SC-009**: With a fake OpenRouter that returns a key-limit `403` and a guardrail `403`, "Signed in on another device" shows 0 times. The key-limit `403` shows the out-of-credits notice when the key read shows 2 credits or fewer.
- **SC-010**: A fake OpenRouter returns `402` three times. The key read shows 30 credits, then fails, then shows 1 credit. "Free Coach is unavailable right now" shows the first two times. The out-of-credits notice shows only the third time.

### Release checks

1. Every acceptance scenario passes in the real app, in light and dark.
2. A red-then-green Playwright E2E with a fake Credits service, fake Google and fake OpenRouter, with before and after videos and a blind video review.
3. Side-by-side screenshots against the design boards, with every difference listed and explained.
4. The TLC model passes with no rule switched off, and each rule fails on a broken model.
5. One live check against the TestFlight Credits service with a test Google account: sign in, one reply, sign out, sign in, delete. The maintainer runs it.
6. English copy is final before the 16 other catalogs are translated.
7. The maintainer approves the release.

## Constraints for the builders

This section names code on purpose, because ADR-0098 names places that differ from the code.

### Where the code changes

- **C-001**: The provider list is in more than one place. Add `enduragent-free` to `LlmProviderSchema` in `packages/coach-contract/src/llm-provider.ts`, `LLM_PROVIDERS` in `packages/core/src/runtime-config.ts`, `LLM_PROVIDER_ORDER` in the preload, the renderer lanes, and the engine model switch in `packages/engine/src/ai-sdk-model.ts`. `laneForProvider()` maps an unknown provider to `api-key`, so it MUST map `enduragent-free` to its own lane. `LlmProviderSchema` also shapes the saved chat queue hold and the usage events, so both contracts change. Old saved data stays readable.
- **C-001a**: The engine has many `provider === "openrouter"` branches. `enduragent-free` MUST also take these: `usage: { include: true }`, the reply cost from OpenRouter (so the daily spend limit counts Free Coach), the context window and the attachment model data. Free Coach accepts images only when OpenRouter's model data says the model does *(Assumed)*. `enduragent-free` MUST NOT take these: fallback models, the free route, and the OpenRouter "Add credits" copy.
- **C-002**: ADR-0098 says "Keychain profile". The auth profile file (`auth-profiles.json`) is plain JSON and MUST NOT hold the key. Add an `enduragent-free` slot to `DESKTOP_CREDENTIAL_SLOTS` in `apps/desktop/src/main/credential-vault.ts` and to its copy in the renderer. The Settings credentials list and its delete button MUST NOT show this slot. The Free Coach row (FR-056) is its only control, and a test checks this.
- **C-003**: `readOpenRouterCreditStatus()` reads only `is_free_tier`. Free Coach needs a read of `limit_remaining`. The OpenRouter lane's credit check stays as it is.
- **C-004**: Today `isAuthError()` treats `401` and `403` as one auth failure, and a billing failure on OpenRouter maps to the "Add credits" notice. For `enduragent-free`, `402` and a key-limit `403` start the key read in FR-048. Only a key read of 2 credits or fewer maps to the out-of-credits notice. Only `401` maps to "Signed in on another device". Any other `403` is a model failure (FR-018, FR-024).
- **C-005**: `decideOpenRouterFreeRoute()` and the free-model card MUST never run for `enduragent-free`.
- **C-006**: The notices go through the existing `chatNotice()` and `NoticePlace`. There is no second notice place.
- **C-007**: The sign-in reuses `runLoopbackSignIn()` with redirect host `127.0.0.1`. Its `exchange` step calls the Credits service. Today `exchange(code, verifier)` gets no redirect URI, so the builder keeps the URI from `authorizeUrl` or adds it to `exchange`.
- **C-008**: The Credits service address and the Google client ID are build settings. Tests use a fake Credits service through an acceptance setting, as the OpenRouter acceptance settings do today. No test calls the real Google or spends real credits.

### Free Coach state machine

```mermaid
stateDiagram-v2
  [*] --> SignedOut
  SignedOut --> SigningIn: Continue with Google
  SigningIn --> SignedOut: cancel, timeout, failure, 429 or 503, from SignedOut
  SigningIn --> Before: cancel, timeout, failure, 429 or 503, from OtherDevice or OutOfCredits
  OutOfCredits --> SigningIn: Continue with Google in the AI choice
  OutOfCredits --> OtherDevice: 401 on a balance read, key stored
  SigningIn --> Paused: grants_paused
  Paused --> SigningIn: try again
  Paused --> SignedOut: use your own AI
  SigningIn --> Connected: granted or rotated, more than 10 credits
  SigningIn --> Low: granted or rotated, 1 to 10 credits
  SigningIn --> OutOfCredits: noCredits, or 0 credits
  Connected --> Low: balance 1 to 10
  Low --> OutOfCredits: balance 0, or 402 or key-limit 403 with key read of 2 or fewer
  Connected --> OutOfCredits: 402 or key-limit 403 with key read of 2 or fewer
  Connected --> Connected: 402 or key-limit 403, key read above 2 or failed
  Low --> Low: 402 or key-limit 403, key read above 2 or failed
  Connected --> OtherDevice: 401 on a turn or a balance read
  Low --> OtherDevice: 401 on a turn or a balance read
  Connected --> Switching: connect another lane
  Low --> Switching: connect another lane
  OutOfCredits --> Switching: connect another lane
  OtherDevice --> Switching: connect another lane
  Switching --> SignedOut: new lane connected
  Switching --> Before: canceled or failed
  OtherDevice --> SigningIn: Sign in again
  Connected --> SignedOut: sign out
  Low --> SignedOut: sign out
  OutOfCredits --> SignedOut: sign out
  OtherDevice --> SignedOut: sign out
  Connected --> Deleting: confirm delete
  Low --> Deleting: confirm delete
  OutOfCredits --> Deleting: confirm delete
  OtherDevice --> Deleting: confirm delete
  SignedOut --> Deleting: delete from Privacy, used before
  state Deleting {
    [*] --> EraseWithKey: key stored
    [*] --> GoogleForErase: no key
    EraseWithKey --> GoogleForErase: 401
    GoogleForErase --> EraseWithCode: sign-in done
  }
  Deleting --> SignedOut: erased
  Deleting --> Before: erase failed, sign-in canceled or failed
```

`Before` is the state the athlete was in before the sign-in, switch or delete started, with its key and balance. `OutOfCredits` after `noCredits` has no key and keeps Free Coach as the AI (D-018).

### Model checks before building

- **C-010**: A new TLC model in `verification/models/verify-free-coach/` MUST model the state machine above, the balance reads, the waiting messages and the events. It MUST check these rules:
  - No Free Coach key is on this computer after sign out, a finished switch, or `erased`.
  - Erase never removes the key before the Credits service answers `erased`.
  - `free_credits_low` and `free_credits_exhausted` each fire at most once per grant.
  - The shared free-model offer never shows while Free Coach is the AI.
  - At most one sign-in runs at a time.
  - A failed or canceled switch keeps Free Coach connected.
  - A `403` never leads to "Signed in on another device".
  - Out of credits never starts from a `402` or `403` unless the key read shows 2 credits or fewer.
  - No chat message goes to the Credits service.
- **C-011**: Each rule MUST fail on a broken copy of the model.

### Design before building

- **C-020**: Claude Design boards MUST exist before the build. They are made from `@enduragent/ui` and screenshots of the current app. They use only the guarded scales: font sizes 12, 14, 16, 20 and 24 px. Corner radii are 3, 6, 12 and 9999 px, and colors are `--*` tokens. Each board has light and dark.
  1. First-run AI choice: Free Coach first, with and without Claude Code. Grants paused.
  2. Sign-in waiting and sign-in failed. A browser that does not open uses today's "not finished" text.
  3. Settings Free Coach row: more than 10 credits, low, 0 credits, balance not updated, and the Buy credits message.
  4. Chat notices: low credits, out of credits, signed in on another device, Free Coach unavailable, and the Buy credits message inside a notice.
  5. Delete account: confirmation, deleting, not deleted with **Try again**, and the Google sign-in step.

## Parts and how they talk

```mermaid
flowchart LR
  A[Athlete] --> W[Desktop window<br/>AI choice, Settings, Chat notices]
  W --> M[Desktop main process<br/>sign-in, credential store]
  M -- "browser, loopback PKCE" --> G[Google]
  M -- "code, verifier, redirect URI" --> C[Credits service<br/>credits.enduragent.icu]
  C -- "key, model, credits" --> M
  M -- "erase with key or Google code" --> C
  M --> K[(Encrypted credential store<br/>Free Coach key)]
  M --> P[Coach process]
  P -- "coach turns, ZDR, lowest price" --> O[OpenRouter]
  M -- "balance read" --> O
  W -- "anonymous events" --> E[events.enduragent.icu]
```

Chat text goes only on the arrow from the Coach process to OpenRouter.

## Contract with M1

M1 owns this contract. The M1 spec is in the backend repository and is not merged yet. Each line below starts with **Depends on M1:** because a change in M1 changes M2.

- **Depends on M1:** `GET /desktop/catalog` answers `model`, `creditsPerUsd`, `starterCredits` and `freeGrants` (`"open"` or `"paused"`). It needs no sign-in.
- **Depends on M1:** `POST /desktop/google-grant` takes `{ code, codeVerifier, redirectUri }`. The redirect URI must be `http://127.0.0.1:<port>/<path>`.
- **Depends on M1:** a grant answers `200` with `status` `granted`, `rotated` or `noCredits`. `granted` and `rotated` hold `key`, `model`, `creditsPerUsd` and `remainingCredits` (whole credits, rounded down). `noCredits` holds no key.
- **Depends on M1:** `503 grants_paused` goes only to an account with no grant. An account with a grant gets `rotated` or `noCredits`.
- **Depends on M1:** a key's spend cap comes only from its own limit, so a spent key gets `402` or `403` with `limit_source: openrouter_key_limit`. A rotated or erased key gets `401`. A guardrail block is a `403` without that source. The guardrail has no spend budget (M1 FR-054, FR-055).
- **Depends on M1:** Desktop and iPhone keys share one OpenRouter account. When that account is empty, a key with balance left also gets `402` (M1 key table, row "The OpenRouter account has no credits").
- **Depends on M1:** errors are `503 grants_paused`, `401 google_auth_failed`, `400 invalid_request`, `429 rate_limited` and `503 unavailable`. `google_auth_failed` is only for a bad code or token. `503 unavailable` also means that Google or the Credits service is down (M1 FR-006).
- **Depends on M1:** an account can move its key at most 5 times in one UTC day. Above that the grant answers `429 rate_limited`, and the current key keeps working (M1 FR-019a).
- **Depends on M1:** one credit is `$0.01` of the key's limit, and both sides round down to whole credits.
- **Depends on M1:** `POST /desktop/erase` takes `{ key }` or `{ code, codeVerifier, redirectUri }`, and answers `200` `status: "erased"`, also when it repeats. A key that is not the current key answers `401 unauthorized`.
- **Depends on M1:** a sign-in on another computer disables the old key, so OpenRouter refuses it.
- **Depends on M1:** the usage events service accepts the five new events from the `desktop` surface, `placement` values `settings`, `low_credits_notice` and `exhausted_card`, and the provider value `enduragent-free`.

## Release dependencies and human gates

The maintainer does each of these. No agent does them.

1. M1 is merged and the Credits service runs on TestFlight at least.
2. The usage events service with the new events is deployed before any Desktop build sends them. Until then it refuses them.
3. The Google OAuth client exists as a "Desktop app" client, so any loopback port works. Its public client ID is set in the Desktop build.
4. The OpenRouter guardrail exists, the OpenRouter account is funded, and new grants are turned on. These are M1 gates.
5. The paired website pull request updates `privacy.html` with the Google account, the erase record and the new events. It ships before or with the first Desktop release that offers Free Coach.

## Out of scope for this milestone

- **M1, the backend**: the Credits service routes, the Google code exchange and the token check. Also the budget gate (D-002), the extension of the existing service (D-009), server key rotation and erase, and the usage events allowlist.
- Credit packs and any payment on Desktop.
- Sign in with Apple and email links on Desktop.
- Two computers with Free Coach at the same time.
- Local models, and any change to the iPhone app.
- A Desktop action that deletes all local data.

## Assumptions

- ADR-0098 decisions D-001 to D-012 and behaviors B1 to B10 are the source. Each guess here is marked *(Assumed)*.
- "All 6 new PostHog events" in ADR-0098 means the five new event names plus the provider value `enduragent-free`. The M1 spec reads it the same way.
- B3 and B9 say "card" for the out-of-credits surface. This spec uses the single notice place (D-013), because Chat has one place for notices. The event `placement` keeps the name `exhausted_card` to match M1.
- Desktop gets no account identifier from the Credits service, so the event markers in FR-046 are per grant on this computer only. A second computer can send each event once more.
- Free Coach is built on an epic branch from the latest `origin/main`.
