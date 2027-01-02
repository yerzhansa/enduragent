# @enduragent/desktop

## 0.18.1

### Patch Changes

- 7676312: Delete three commands that only a developer could run, the season review and the two capture commands, and three old files that only tests called. The app syncs and coaches as before.

## 0.18.0

### Minor Changes

- 162fd25: User-facing: The app no longer connects to Telegram. If you paired a bot, it stops answering, and its saved token, command menus and usage session and the list of Telegram users you allowed are deleted from this computer. The bot stays in your Telegram account until you delete it with BotFather.

  User-facing: If you run your own Enduragent bot from the same folder and also connected a bot in the app, pair your own bot again after this update.

### Patch Changes

- 29ee2d8: Send the coach's Plan reading tool with one object as its input form, so that a provider that accepts only object forms no longer answers HTTP 400 to every message. Remember a refused reply until a reply completes, so that a passed connection check alone no longer counts as proof that replies work.

  User-facing: Fixed a cause of "ChatGPT refused this request." that could stop every reply with ChatGPT sign-in or your own AI key.
  User-facing: After a refused reply, the app now keeps warning that replies may fail until a reply goes through again.

- 1c92ce1: Delete the old menu bar popup, which nothing has opened since the native menu replaced it, and refuse every address that ends in `.html` except the main window's.
- 6c6ca91: After the delete of an AI provider's key that ended with an error, ask the coach once, for at most 10 seconds, if it still has a key for that provider. When it has none, the delete worked and the saved key is deleted. Until now the app sent the saved key again.

  User-facing: A deleted AI provider key no longer comes back by itself when the app missed the coach's answer.

- 6c6ca91: Start the download of training data again when a Disconnect of intervals.icu stopped it and then did not go through: a reply had started, the settings file could not be written, or the 25 seconds passed. The new rides come first, and then the download of the older training data goes on. A sync that waits behind such a Disconnect is no longer stopped.

  User-facing: If disconnecting intervals.icu does not go through, the sync that it interrupted now runs again by itself, so your new rides still arrive.

- 6c6ca91: After a Disconnect of intervals.icu that ended with an error, ask the coach once, for at most 10 seconds, if it still has a key. When it has none, the Disconnect worked: the access is revoked and the saved key is deleted. Until now the app sent the saved key again.

  User-facing: Disconnecting intervals.icu no longer connects it again by itself when the coach removed the connection but answered too late.

- 534b55b: User-facing: When the coach catches up on saving new facts from a long chat to its notes, it now takes the chat part by part. Until now it could lose the newer facts.
- faf7cb7: User-facing: The coach no longer calls a goal achievable when it could not check it. It is told what is missing, such as your weight for a goal in W/kg. When you give one goal in watts and one in W/kg, it checks both.
- 9bfe91e: User-facing: Mac: the keyboard focus now stays on the update button when it turns off, for example while an update downloads.
- faf7cb7: User-facing: The coach no longer loses an older injury, equipment detail or note when you tell it about a new one in a later message.
- 868758c: User-facing: Your note and the coach's verdict now come back with a ride that left the app for a moment. Before, a download that ended late could hide them.
- 1680372: On a Mac, when the app cannot use its key folder, find that cause in the main process and hand it to the window as a typed reason. Every place that saves, reads or removes a key names the folder and says what to do. Windows keeps its old messages, because a Store install does not know the real path of the folder.

  User-facing: On a Mac, when Enduragent can't use the folder where it keeps your keys, it now names that folder and says how to fix it. Before, it blamed macOS encryption or told you to try again.

- bf7cd0d: Set the mode of the credential folder back to 0700 at the start when the folder belongs to the athlete, is a real folder and only its mode is wrong. Do the same for the old Telegram folder, whose mode locked every key too.

  User-facing: Saved keys open again after another tool changed the permissions of their folder, for example during a restore. Before, every key said "Enter again" and could not be saved or removed.

- fc5535d: Stop the frame of an open list from animating its height. With Reduce Motion on, the UI kit gives every element a transition of 0.01 ms, so the list measured its old height and kept its scroll arrow over the last row.

  User-facing: With Reduce Motion on, the scroll arrow in a list no longer stays over the last choice.

- 75783a6: User-facing: When your saved notes are long, the coach no longer loses an older injury, health detail or other note that it was not shown when it saves a new one.
  User-facing: With ChatGPT sign-in, Free Coach or your own AI key, old notes that the coach was not shown also stay saved when it sums up a long chat.
  User-facing: With Claude Code or Codex as your AI, the coach no longer drops the middle of a very long group of notes. It can add to such a group until the group is full, and then saves to today's notes. It can no longer take an old line out of it.
- 8d55902: User-facing: With Claude Code or Codex as your AI, the coach now saves new facts from a long chat to its notes before it shortens the chat. Until now it could forget them.
  User-facing: On a day with a lot of chat, the coach now waits for a later day when it cannot finish saving new facts to its notes. Until now it stopped halfway and could lose some of them.
- ea251a8: User-facing: Rides that an older version put on the wrong day go back to the day you rode them at the next sync. If you confirmed the workout of the wrong day for such a ride, it keeps that workout and now shows it as moved.
- 192443d: User-facing: When you make a Plan, limits that you typed but did not add are now read before the next step, and you see them in the list first.
  User-facing: If no working AI can read the limits that you typed, that step of Plan creation now says so.
  User-facing: If your race comes after the Plan ends, the Draft is now called a base Plan and shows both dates.
  User-facing: If your ride days change from week to week, the app now says that you pick your rides day by day in Chat, and it no longer calls open days rest days.
- 4ce25ff: Store what today's planner gets from the plan scorecard as a baseline, so that a worse plan turns a test red, and show that the scorecard rejects five useless planners. The planner does not change.
- 8466c3c: Show the plans of a few fixed athletes week by week on a local page, with the scorecard rules that each plan breaks, and explain in a guide how to run the scorecard and add a check. The planner does not change, and the page does not ship with the app.
- 4d6e00b: Score a cycling plan for copied weeks, progress, recovery, taper and other training rules, and prove that each rule catches the fault it is meant to catch.
- 47b29a7: Add the update logic for a Microsoft Store install. It is switched off.
- 7065387: Delete eight requests of the coach process that nothing sends, the reply states that nothing shows, and coach code that nothing uses. Six requests of the main process are now refused when the window sends them. The protocol number goes from 43 to 44, so an app of this version replaces an older coach process that still runs.
- 2cff380: Delete code of the desktop process that nothing uses: a start-up check that no workflow starts, two bridge members, the export of one activity, unused scripts and five texts in 17 languages.
- d98f1d2: Delete the unused file import package and store code that no part of the app calls. Every saved file still opens.
- 09f8f20: Delete tests that prove nothing, old reference pictures, unused test helpers and one state model that never reads the code.
- c1bc503: Delete window code that nothing uses, and 207 texts in 17 languages that no screen shows. The catalog check now also warns about a text that no production code uses.
- db9b6fd: Delete two parts of the ride import that nothing in the app could switch on: the repair of ride streams, and the merging of rides by a saved answer. Every ride is stored as before, in every store that the app could make.
- 612cc03: Delete the two requests that only the Telegram bot sent: the one that started a new conversation, and the one that asked if a conversation exists.
- 89777cc: Delete the code, texts and verification models that only the Telegram bot used.
- 3cdce05: Keep in the saved message how its reply ended and which notes it saved. A reply that the AI ends without a proper end is a cut reply, and one without text is a failed reply.

  User-facing: When a reply is cut off before its end, Chat now says so and offers Retry and Discard, also after a restart.
  User-facing: When the coach saves a note and then fails to answer, Chat now says that the note was saved, and Retry no longer saves the same note again.
  User-facing: When the coach answers and saves a note at the same time, Chat now keeps the answer. Before, "I ran out of steps…" could take its place.
  User-facing: After your AI refuses a message, Chat and Settings now say that it refused, not that it didn't answer a test message.

- dcd5a75: fix(coach): never wait for a running reply while holding the store lane, so a settings swap at the app start or a later try of it cannot block Chat

  User-facing: A message sent right after the app opens now gets a reply that ends. Before, Stop could stay on and hold back every later message until you quit the app.

- 6673e27: User-facing: Mac: when an update is ready, the button in the sidebar now says “Restart to update”.

  User-facing: Windows: Settings now says that the Microsoft Store updates Enduragent. Before, it said “Updates unavailable”.

- beb3b57: After Retry, write every save of the coach, except the same note as one that an earlier try of the reply saved. The request names the saved notes, so that the AI does not save them again.

  User-facing: When you press Retry after the coach saved a note, every new fact that it saves then is kept. A note that it repeats in other words can stand twice.

- 868758c: User-facing: A ride now stays on the day you rode it when its file has no local time, and the app suggests that day's workout for it. Before, an evening or an early ride could move to the next day or to the day before.
- 81b4ed6: Six state models of the repository now share one runner, and two runs of these models at the same time no longer use the same temp files.
- bf7cd0d: Refuse every change of the intervals.icu connection at once with `busy-replying` while a reply runs, and send the saved sign-in again every 5 seconds until the reply has ended, for 10 minutes at most. Do the same after a restart of the coach process. When intervals.icu refuses the saved athlete ID after the reply, check the key again and send it with the new approval, because the first approval went with the refused call. Show the sign-in as "Completing sign-in…" while it waits, and read its state again when the wait ends, whichever part of the app ended it. Sync once from the window when a new sign-in replaced a refused one and the last sync had failed.

  User-facing: An Intervals.icu sign-in made while the coach is replying now connects by itself when the reply ends.
  User-facing: Settings no longer says that an Intervals.icu sign-in failed while the app still works on it, or after it has connected.
  User-facing: The sidebar no longer stays at "Sync needs attention" after a new Intervals.icu sign-in replaces one that stopped working.

- e5cedc0: Replace the check that keeps real rides and athlete IDs out of the repository with a much smaller one, and delete tool code and root dependencies that nothing uses.
- 11fe104: Correct sentences in the README, the notices and the guides that no longer matched the app.
- dbe37cb: Close the open review findings of the Microsoft Store update path, which stays switched off. Main now says that a downloaded update comes from the Store, a download report with an impossible size is ignored, and an end-to-end test follows a Store install from the click to its answer in the real app.
- e4dd3eb: fix(coach): let a new app version take over from a running coach process with an older protocol number

  User-facing: After an update, Enduragent opens even if the previous version's coach is still running in the background.

- 43023f8: User-facing: With Claude Code or Codex as your AI, the coach no longer replaces an older injury, equipment detail or note that it had not read yet when it saves a new one.
  User-facing: With Codex 0.130 or older, the coach can still add notes about injuries, equipment and other facts, but can no longer take an old line out until you update Codex.
  User-facing: When the coach changes its notes, an old FTP number no longer moves to a line with different words.
- 522e8f4: fix(settings): say what usage data holds at the "Share usage data" switch, instead of "anonymous counts", and read that line to screen readers

  User-facing: Settings now says plainly what "Share usage data" sends and what it never sends.

- b19d33a: Add a native Windows module for Microsoft Store updates, checked from the installed Store package in CI. The app does not use it yet.
- Updated dependencies [47b29a7]
  - @enduragent/core@0.4.7
  - @enduragent/coach@0.6.3

## 0.17.0

### Minor Changes

- 7cab624: feat(usage-events): send the version context, update steps, every button press, outcomes and a feedback link

  User-facing: With "Share usage data" on, the app now also counts which buttons you press, what comes of it, which error it shows, when it updates and, once a day, your settings. It never sends button text, what you type, or your Plan and ride data.

  User-facing: A note you send through Send feedback is now linked to that session's anonymous usage data while "Share usage data" is on, and the form says so behind its ⓘ.

  User-facing: Settings › Privacy lists every kind of event the app sends.

### Patch Changes

- 479db7c: fix(coach): give Claude 5 models their full reply size instead of 4,096 tokens

  User-facing: Replies from Claude Sonnet 5.5, Opus 5.5, Haiku 5.5, Fable 5.2 and Sonnet 5 are no longer cut off after about 4,000 tokens of thinking and text.

- 4cd4a4b: fix(coach): give the coach power and heart rate for each lap and each interval of a ride

  User-facing: The coach can now show power and heart rate for each lap and each interval of a ride synced from intervals.icu.

- 9cd9390: feat(coach): remove the output caps and the tool-call limit from desktop's coach

  User-facing: The Coach is no longer held to a fixed reply length or to ten tool calls per message.

  User-facing: Card text and conversation summaries are no longer cut short by a token limit.

- bdc2b1a: User-facing: When your Draft scrolls out of view, a line above the message box keeps Activate Plan in reach.
- 0e94e1e: fix(core): fall back to free models that are answering when OpenRouter's free router fails

  User-facing: The free OpenRouter model now fails less often, because its backup models are ones that currently answer.

- a4189cb: feat(desktop): mark a lap whose missing power readings lower its average in Planned against done

  User-facing: In Activity review, a lap whose average power is lowered by seconds with no power reading now has an asterisk in Planned against done, and an ⓘ under the table explains it.

- faf3554: User-facing: You can now pick Claude Sonnet 5.6, Claude Opus 5.6, Gemini Helium, MiniMax M4 and GLM-5.4 in Setup and Settings, and outdated models are gone from the lists.
  User-facing: New ChatGPT sign-ins now start on GPT-6 Luna. If you used GPT-5.6 Sol or GPT-5.6 Luna with ChatGPT, the app moves you to GPT-6 Luna, because ChatGPT no longer offers them.
  User-facing: The model lists no longer label a model as "recommended".

  Bundled model catalog seed revision 13, matching the published catalog revision 13. New defaults: Anthropic `claude-sonnet-5-6`, ChatGPT sign-in and Codex agent `gpt-6-luna`, MiniMax `MiniMax-M4`, Z.ai `glm-5.4`. Saved configs that name `gpt-5.6-sol` or `gpt-5.6-luna` on ChatGPT sign-in, or `gpt-5.6-sol` on the Codex agent, load with `gpt-6-luna`. Every other id the list dropped is still served by its provider, so a saved choice is kept and Settings offers its successor. The published `gpt-6.3-astra` entry needs a compatibility profile this app does not install, so it is not offered.

- 8b3fa0c: fix(engine): average a lap's power in Planned against done over every recorded second, as the Laps table does

  User-facing: In Activity review, a lap's Done power in Planned against done now counts a second with no power reading as 0 W, so it matches the Laps table when a power meter drops out.

- 2e7aa31: Settings › Privacy says what usage data never includes in two short sentences instead of two long lists, and the Send feedback form has no info button, no line under its title and no label above the note box.

  User-facing: Settings › Privacy is shorter: two sentences say what usage data never includes, and a link opens the full list of what is sent.
  User-facing: The Send feedback form shows only its title, the note box and the buttons.

- db7e2af: chore: remove the self-hosted npm bot, its release tools and its docs from this repository
- 85ac769: feat(desktop): show the values intervals.icu works out for each interval on the ride page

  User-facing: A ride's Intervals table now also shows max power to weight, the power zone's watt range, 5 s power variability, decoupling, strain score and its three parts, average grade, left leg balance, stride and step length.

- ed6e219: feat(desktop): show a ride's laps and intervals on its page, with power and heart rate for each

  User-facing: A ride's page in Activity review now lists its laps and its intervals, with power, heart rate, cadence, speed, climbing and time in each zone.
  User-facing: A lap's left and right balance now shows whether the head unit stored it as a whole percent or in hundredths.

- 23a8b28: fix(review): show the left leg's share and the grade correctly for intervals read from the synced ride file

  User-facing: A ride's intervals now show the correct left leg balance and average grade when Enduragent is offline.

- 57ead09: feat(usage-events): report a reply that ran out of time as `timeout`, apart from `network`

  User-facing: With "Share usage data" on, a coach reply that the app stopped waiting for is now counted as a timeout, apart from a lost connection.

- 0f1fe21: fix(core): skip the workout store's folder sync on Windows, which refuses it

  User-facing: On Windows, the coach can finish its replies again instead of saying "The coach couldn't respond."

- Updated dependencies [faf3554]
  - @enduragent/core@0.4.6
  - @enduragent/i18n@0.5.10
  - @enduragent/coach@0.6.2

## 0.16.2

### Patch Changes

- 1f1fe0e: fix(engine): answer with a model the ChatGPT account offers when it refuses the selected one

  User-facing: The coach now replies when you sign in with ChatGPT, including on a free ChatGPT plan.

- 091b120: When ChatGPT refuses a reply, the app now records why. A rejected model is reported as an unavailable model, a plan without access as a plan problem, and a missing sign-in as signed out. The local log keeps the HTTP status and the error code of each refusal, and never the message or the sign-in token.

  User-facing: If ChatGPT can't use the chosen model, or the ChatGPT sign-in is missing, the app now says so instead of "The coach couldn't respond."

- 1c29312: When Claude refuses a reply on the Claude sign-in route, the app now reads the status the Claude CLI reports. A rejected model is reported as an unavailable model and a rejected request as a rejected request. Before, both were treated as a Claude outage and retried.

  User-facing: If Claude can't use the chosen model, the app now says the model is unavailable instead of saying Claude is having trouble.

- 84e9c63: Count two more anonymous first-run steps: `setup_shown` when the Setup card is shown and `sign_in_started` when a browser sign-in starts, with the service only (`google`, `openrouter`, `chatgpt` or `intervals`).

  User-facing: Enduragent's anonymous usage data now also says when the Setup card was shown and when you started a sign-in, never with which account.

- c6002b1: The partial text of a cut-off reply is now cleared only when a new attempt starts streaming, not as soon as the failure is seen.

  User-facing: A reply that fails for good, or that you stop while it is retrying, keeps the text it had already written.

- b17379e: User-facing: Activate Plan no longer sends you to the Calendar when your current Plan has not loaded; it checks the Plan itself.
  User-facing: When you ask the coach to create the plan at a ready Draft, it tells you to press Activate Plan.
  User-facing: If the answer to Activate Plan is lost, the app asks again by itself instead of leaving you unsure.
- 32a9522: The chat reply watchdog now treats provider keep-alives (Anthropic pings, OpenRouter processing comments) and an open thinking block as signs of life, so a model that thinks silently or a queued free model is no longer aborted after 30 seconds. A reply cut off mid-text by a timeout, network or server error restarts by itself when nothing was saved.

  User-facing: Replies no longer fail as a network error while a thinking model or a busy free model is still working.
  User-facing: A reply cut off by a connection problem now starts again by itself instead of asking you to resend.

- c70b136: ChatGPT and OpenRouter sign-ins send the browser back to `localhost`, but the app listened on `127.0.0.1` only, so a browser that resolved `localhost` to the IPv6 loopback address never reached it. The app now listens on both loopback addresses for those two sign-ins.

  User-facing: ChatGPT and OpenRouter sign-in now finishes when your browser reaches the app over IPv6.

- 281bc51: Check that a newly connected AI answers. After a key, sign-in or model change the app sends one tiny test message (no athlete data) and shows the result on the AI row in Settings and in Chat: works, key rejected, no credit, model not available, not answering or can't be reached. A rejected key, missing credit or unavailable model is shown before the first message, and messages wait until it is fixed. Provider errors with status 400 or 404, and errors sent inside a successful response, are now read for what they say (key, credit, model or a refused request) instead of ending as an unexplained failure.

  User-facing: Enduragent now checks that your AI answers as soon as you connect it, and tells you if the key, credit or model is the problem.
  User-facing: When a reply fails, the notice now says why and offers the fix, such as choosing another AI, instead of only Retry.

- ffa2bd4: Send Z.AI requests to the address Z.AI documents (`https://api.z.ai/api/paas/v4`) and move saved setups off the old one, which never answered.

  User-facing: Z.AI (GLM) now answers. Earlier versions sent every message to an address Z.AI does not serve, so each reply failed.

## 0.16.1

### Patch Changes

- 0217f74: While the coach replies, the Chat message box keeps its usual placeholder ("Message your coach", or the Draft hint at the Draft step). The "Coach is replying…" status line above the box is unchanged.

  User-facing: The message box keeps its usual hint while the coach replies.

- 70a79fc: When Google sign-in for Free Coach works but a later step fails, the app now says what happened instead of saying the browser step was not finished. It says when Free Coach couldn't start, when the sign-in couldn't be saved, and when the Google account has no free credits for a reply.

  User-facing: If Free Coach sign-in works in Google but Free Coach still can't be used, the app now says why instead of "not finished in the browser".

## 0.16.0

### Minor Changes

- 5a2ddfb: Offer Free Coach in the desktop app.

  User-facing: New: start coaching with a Google sign-in and free starter credits, with no AI key needed.

### Patch Changes

- 519b247: Every place the app moves keyboard focus on its own now asks the same check, so a late result, a new card or a closing panel no longer takes focus from where the athlete moved it. A check fails the build on any new direct focus call. After Sign out of Free Coach, a click elsewhere no longer pulls focus back to Change.

  User-facing: When you move keyboard focus somewhere else while something loads or saves, focus now stays where you put it.
  User-facing: After Approve, Apply to Plan, Cancel or Not now, a later coach card no longer pulls focus out of the text box.

- ace42bb: When Google sign-in for Free Coach works but the computer cannot save the sign-in, the app now says so instead of saying the browser step was not finished. On a Mac without Keychain encryption it also shows the same Keychain line as other saved sign-ins.

  User-facing: If Free Coach sign-in works but your computer can't save it, the app now says that and offers Try again.

- 765b0f9: Keyboard focus no longer drops to the page after Plan creation's Discard creation or Activate Plan, a Plan Change's Undo, today's workout choice, a morning check's Ride as planned, Attach files, Export workouts, Life happened, End Plan, Keep, Put it back and Move. The pressed button keeps focus while it works, then focus moves to the line or place that shows the result.

  User-facing: After Discard, Activate, Undo, Ride as planned and other busy buttons, keyboard focus now stays on the pressed button and then moves to the result, instead of jumping to the top of the page.

## 0.15.1

### Patch Changes

- e17a369: Adds Free Coach, an optional AI lane with a Google sign-in and free starter credits, still hidden in builds with no Google client ID. The privacy guide describes the optional Google account, what the Credits service keeps and for how long, when Desktop reads the Free Coach offer, where the Free Coach key lives, that chats go straight to OpenRouter, and the five Free Coach usage events.
- e720da3: When a Free Coach reply ends because the key moved to another device or the credits ran out, Chat ends the reply at once and shows the message waiting. A sign-in turned away for now offers Try again in the Chat notice. After a switch to another AI, the Free Coach notice, status and API key form go as soon as the new AI replies, and Settings › Coach route never shows Free Coach or its model for the new lane or after Sign out. After a Google sign-in, the Setup card shows Free Coach connected at once and the connected line sits above the reply it enabled. Jump to latest no longer covers an AI choice open in Chat.

  User-facing: When your AI turns a message away, Chat stops showing "Coach is replying…" and the Stop button right away.
  User-facing: The Jump to latest button no longer covers the AI choice while it is open in Chat.

- a8279ef: Adds the base for Free Coach, an optional AI lane with free starter credits for Google sign-in, with nothing wired into the screen yet. The provider value `enduragent-free` is valid in every provider list, the saved chat queue and the usage events; the Free Coach record, view, chat action and change have contracts; core has a client for the Credits service's catalog, grant and erase routes; the engine sends Free Coach turns to OpenRouter with zero data retention, no data collection, the lowest price and a capped reply size; the usage catalog has the five Free Coach events; and the coach process lets the window send only the Free Coach focus event.
- d593b3a: Free Coach matches its design boards for focus, icon and spacing. Continue with Google in the Setup card picker moves focus to Cancel sign-in. After Sign out or an account delete in Settings, focus goes back to the AI choice instead of the page. The Privacy delete's Continue with Google shows the browser icon, sign-in result lines in the reply card use the board's line height, and the AI menu has space above "Or use your own AI". Desktop app tests now put a stand-in for Claude Code first, turn Claude Code off unless a test brings its own stand-in, and refuse to launch if the app would run the machine's own.
- c55c536: Orders the Free Coach key removal against a sign-in, a switch to another AI and a restart: the removal after a switch no longer deletes a key that a sign-in stored after the switch, the model update at launch no longer selects Free Coach again after a switch, and a quit after a successful account delete no longer leaves the key on this computer.
- d312b93: Adds the main-process side of Free Coach, still hidden in builds with no Google client ID: the Google loopback sign-in, the Credits grant, catalog and erase calls, an encrypted key slot that Settings does not list, sign out, account delete, the switch to another AI, and the IPC and preload bridge that the window will use. Free Coach requests never get the OpenRouter free route, and a credential store reset reports the lost key.
- 2ccbe02: Adds the Free Coach Settings row, the Enduragent account entry in Settings › Privacy and the account delete flow, still hidden in builds with no Google client ID. The row shows whole credits left and has Buy credits, Switch AI, Sign out and Delete Enduragent account, with Sign in again when Free Coach is signed in on another device. Privacy offers the delete when this computer used Free Coach before and lists the Free Coach usage events. The Coach section names Free Coach as the route with no model picker. The delete's Google step can open its sign-in page again from the window.
- bebade2: Keeps keyboard focus on the AI row's Change button after signing out of Free Coach in Settings, instead of losing it when the row redraws.
- 28e2abf: User-facing: Keyboard and screen-reader users keep their place after Send on a Chat workout card: focus stays on the button while it sends, then moves to the Sent line or to the line that says what went wrong. Pressing Try again keeps focus on the button the same way.
  User-facing: Open Calendar from Chat now moves keyboard focus into the Calendar right away, then to the workout's details, unless you have already moved somewhere else.
  User-facing: Screen readers now read the Calendar as a table with a header row.
  User-facing: Calendar panels that open after a wait, like Approve, no longer pull keyboard focus away from the sidebar or the week buttons.
- Updated dependencies [9a40e82]
- Updated dependencies [a8279ef]
- Updated dependencies [209d177]
- Updated dependencies [ed40faf]
- Updated dependencies [d312b93]
- Updated dependencies [743afb4]
- Updated dependencies [2ccbe02]
- Updated dependencies [74a5483]
- Updated dependencies [cd039b4]
  - @enduragent/coach-contract@0.7.1
  - @enduragent/core@0.4.5
  - @enduragent/coach@0.6.1
  - @enduragent/i18n@0.5.9
  - @enduragent/coach-client@0.1.18

## 0.15.0

### Minor Changes

- 6ffb71c: User-facing: Calendar now shows the workouts the coach sent to intervals.icu, even with no Plan, and you can ask the coach about one or remove it.
  User-facing: When a day already has a Plan ride, the workout card lets you add the new workout alongside it or replace it.

  Release 2 of spec 004 (desktop Chat simplification): custom workouts in Calendar and the same-day choice on the workout card, translated into all 17 languages.

### Patch Changes

- da9ba9f: User-facing: If a custom workout is deleted in intervals.icu while you keep or restore it, Calendar now says "Not on intervals.icu" and no longer offers Keep or Restore, even after you move to another week.
  User-facing: Keep and Restore now act only on the versions you saw. If intervals.icu changed the workout again, Calendar changes nothing and shows the new choice.
- c232645: User-facing: If removing, keeping or restoring a custom workout fails after you move to another week or page, Calendar still tells you.
  User-facing: Calendar shows a workout sent from Chat as soon as the send finishes, even when Calendar is already open.
  User-facing: When a custom workout's details stay open on another week, its date links back to that week.
- 84bb5c7: User-facing: Ride power and heart-rate charts line up again after you change an activity's start time in intervals.icu.
- Updated dependencies [6ffb71c]
- Updated dependencies [84bb5c7]
  - @enduragent/coach@0.6.0
  - @enduragent/coach-contract@0.7.0
  - @enduragent/coach-client@0.1.17
  - @enduragent/i18n@0.5.8
  - @enduragent/core@0.4.4

## 0.14.2

### Patch Changes

- 8379036: User-facing: Sync no longer stops with "Sync needs attention" after you change an activity's start time in intervals.icu.
  - @enduragent/coach@0.5.2
  - @enduragent/core@0.4.3

## 0.14.1

### Patch Changes

- 4366fc1: User-facing: Sync now recovers by itself when intervals.icu updates your sport settings or ride streams in place, instead of stopping with "Sync needs attention".
  - @enduragent/coach@0.5.1
  - @enduragent/core@0.4.2

## 0.14.0

### Minor Changes

- d86d67a: User-facing: Chat is rebuilt. Send messages at any time, even while the coach replies; they wait in view and go in order.
  User-facing: Workouts, Plan changes and questions now appear as cards in the conversation, and nothing changes until you press a button.
  User-facing: Search, jump to a date and the / menu are gone from Chat.

  Release 1 of spec 004 (desktop Chat simplification). Removes the old Chat window, its queue and answer-box requests, the switch between the two Chats, the short-lived full form of `plan.list`, and the old Chat's texts from every catalog.

### Patch Changes

- d86d67a: User-facing: A new workout card, and its "Sent" line when you press Send, no longer show above your message for a moment while the Coach finishes its reply.
- d86d67a: User-facing: When you ask the Coach to change a workout of your Plan, it now shows the change card right away instead of asking you to confirm in words first.
- d86d67a: User-facing: The new Chat and the Feedback form now appear in your chosen language, in all 17 languages the app supports.
- d86d67a: User-facing: A ride you drop while another import or a sign-in is still running is now imported right after it, instead of being ignored.
- d86d67a: User-facing: Ride files dropped one after another now share one import line that counts every file, so a set-aside file no longer hides behind the next import, nor the next import behind it.
- d86d67a: User-facing: When the coach starts slowly, the app no longer asks you to connect an AI you already set up.
- d86d67a: User-facing: The Channels heading and a few small labels in Settings are now larger and easier to read.
  User-facing: The "Saving…" text in Settings and the text shown while a page loads are now darker and easier to read.

  The Telegram section's Channels heading now uses the shared Settings heading style (12 px, `--ink-2`, WCAG AA) instead of its own 11 px `--ink-3` copy. The palette names, the Telegram pairing expiry note and the restriction step numbers move from 10–11.5 px to 12 px. The page subtitle ("Saving…" in Settings) and the lazy-page loading text move from `--ink-3` to `--ink-2`.

- d86d67a: User-facing: The sidebar Sync label, the sync status line and the Settings section headings are darker and easier to read.
  User-facing: The sidebar note about blocked Strava rides is larger and easier to read.

  The sidebar Sync action, the sync detail line and Settings headings now use the `--ink-2` token (WCAG AA in light and dark), and the headings move from 11 px to the 12 px scale size. The Strava restriction label moves from 11 px to 12 px and from `--warn` to the app's AA amber text colour (`warn-ink`).

- Updated dependencies [d86d67a]
- Updated dependencies [d86d67a]
  - @enduragent/coach@0.5.0
  - @enduragent/coach-contract@0.6.0
  - @enduragent/coach-client@0.1.16
  - @enduragent/i18n@0.5.7
  - @enduragent/core@0.4.1

## 0.13.0

### Minor Changes

- 855fb58: User-facing: When your AI key is rejected, has no credit, or can't use the chosen model, Coach says which and how to fix it, and keeps your message waiting.
  User-facing: The waiting message sends by itself once you switch AI or edit the key, also after you restart the app.

  ADR-0095 Slice 4. An auth, billing or model failure on a turn the model never accepted releases the queue claim and stores an `ai-failed` hold (error kind, provider, and a fingerprint of the AI access) on the chat queue file, instead of `retryRequired`. The hold clears when the access fingerprint changes, turns into `no-ai` when the AI is disconnected, and a billing hold is rechecked once when the athlete returns from adding credit. The classifier maps a provider's model 404, Anthropic's low-credit 400 and `insufficient_quota` to the right kind. `coach_reply_finished` gains `error_kind` on failed replies.

- 3f2963d: User-facing: When your OpenRouter account has no credits, or your credits run out, Coach offers OpenRouter's free model and keeps your message waiting until you choose.
  User-facing: After you choose the free model, a quiet note says so and offers Add credits; if OpenRouter's privacy settings block free models, Coach says how to allow them.

  ADR-0095 Slice 5. `decideOpenRouterFreeRoute` now offers the free model to a paid account whose credits ran out (Option A) and takes the stored consent with the credit status it was given under, so only a never-paid account buying credits ends it. Main stores that consent per OpenRouter key (a key fingerprint in `openrouter-free-route.json` in the app's user data), forgets it on a new key, a disconnect, or a return from the credits page for an account that had paid before, and sends a non-persisted `free_route` flag on every runtime configuration. The daemon routes the chat, summary and memory models through `openrouter/free` only while that flag is set, which also changes the AI access fingerprint so a held billing message is released. The renderer re-reads the credit status at start and on every window focus while OpenRouter is the active AI. `free_model_offered` and `free_model_used` now have emitters.

- b2b2067: User-facing: Enduragent now shares anonymous usage data from first launch without a separate popup, with a short note in the Setup card. You can turn it off any time in Settings › Privacy.

  ADR-0095 Slice 2. Removes the desktop usage notice card, setup notice, undo bar, and in-memory hold so desktop usage events send from first launch. Adds a muted usage line with "What we send" and "Turn off in Settings" links to the Coach Setup card footer when sharing is active, focuses Settings › Privacy when opened from that link, keeps existing v1 `usage-events.json` files readable while writing `noticeAcknowledged: true` for older readers, trims unused i18n keys, and updates `guides/privacy.md`.

- 38f3380: User-facing: A message you send before choosing an AI now waits in Coach with a note, and sends by itself once you connect an AI.
  User-facing: While the coach writes, Coach now says "Coach is replying…".

  ADR-0095 Slice 3. The daemon chat queue gets a typed `no-ai` hold (queue file v3, reads v2), refuses to claim or call a model while no AI is saved, and clears the hold and sends once an AI is configured. `message_sent` moves from the renderer's enqueue tap to the daemon, fired once per queued message at its first accepted turn and recorded as `sentRecorded` so Retry and restart never count it twice. The Coach timeline shows the waiting message with a local ai-needed card (Boards 3, 3b, 3c), and the Setup card's Coach AI row points to it so there is one place to choose an AI.

### Patch Changes

- 19fa38b: User-facing: Once an AI is connected, an empty Coach shows a few questions to try, and one click sends one.
  User-facing: While your first rides sync, Coach's Training context and the sidebar say "Syncing rides…"; with no training data, the sidebar says "No training data yet".
  User-facing: With no AI, Activity review asks you to choose one for the coach's verdict, and Choose AI takes you to where you choose it in Coach.
  User-facing: With no AI, the Plan limits step says to choose one below to turn typed limits into chips; Skip still builds your Plan.

  ADR-0095 Slice 6 (Boards 6a, 6b, 7a, 7b). `coachSetupView` gains `starters` (with-rides once training data is connected, without-rides before, only for an empty conversation with a saved AI and nothing waiting). `StarterPrompts` sends through the composer's `chatActions.submit`, so a starter joins the chat queue. "Syncing rides…" reads the existing first-sync state. Choose AI is a one-shot store request, stored only while `coachSetupView().chooser` names a surface, and only that surface takes it: the Setup row opens the Board 2 picker, and the ai-needed reply scrolls into view and focuses its first AI choice. The limits line shows only while a chooser is on screen, and has no button of its own. Activity review re-reads the shown ride's review when an AI turns ready. The old `activity.review.verdict.noModel` copy leaves every catalog.

- c7919bc: User-facing: Key, credit and free-model notices in Coach, and the waiting-message labels, now appear in your language.

  ADR-0095 Slice 7. Translates the 31 English-only keys from Slices 3–5 into all 16 translated catalogs and removes the `onboardingV2` entry from `unshipped-flags.json`, so `check:catalogs` covers them again.

- Updated dependencies [855fb58]
- Updated dependencies [3f2963d]
- Updated dependencies [19fa38b]
- Updated dependencies [c7919bc]
- Updated dependencies [b2b2067]
- Updated dependencies [38f3380]
  - @enduragent/core@0.4.0
  - @enduragent/coach@0.4.0
  - @enduragent/coach-contract@0.5.0
  - @enduragent/i18n@0.5.6
  - @enduragent/coach-client@0.1.15

## 0.12.0

### Minor Changes

- 68b8693: User-facing: Enduragent now opens straight on Coach. You can type, browse Calendar and Activity review, and set up your AI and rides from a card in the conversation.

  ADR-0095 Slice 1. Deletes the full-screen setup gate; the language screen is the only gate. Setup status is checking, loaded or unavailable and never blocks the shell. The chat controller's single readiness check splits into "can type" (language picked) and "can drain" (setup loaded and an AI ready), so a message typed with no AI waits in the queue and sends once an AI connects. One selector (`coachSetupView`) decides the Setup card, the rides chip and the connection receipts. The Setup card's Coach AI row opens a picker (Claude Code when found, OpenRouter, ChatGPT, or an API key); Settings keeps its own setup panel, with placement-suffixed ids and drafts. First sync now starts when training data first connects.

### Patch Changes

- a88d2c3: User-facing: Plan change previews for a flexible plan now count workouts that have no day yet, so choosing today's workout no longer shows your plan totals jumping from 0 min.

  Fixes PC-1 (`FlexibleChoicePreservesPlanTotals`). `planTotals()` sums every workout, dated or not. The `weekly-duration` trim budget keeps counting only dated workouts, through the shared `datedMinutes()` helper. The coach's kept-edit approval now uses `planTotals()` too, instead of its own copy of the old sum.

- c14b8df: User-facing: You can now remove queued messages in Coach before connecting an AI.

  `QueuedMessages` gated the Remove button on `setupReady` instead of `canType`, leaving queued messages unremovable before AI setup completed and racing initial setup settlement in `chat-queue-relaunch.integration.test.ts`.

- 14305b9: User-facing: Coach retry, decision, and AI-backed plan controls now stay disabled until an AI is connected instead of failing or doing nothing on click, while local queue removal, discard, and skip keep working without an AI.

  Fixes the remaining ADR-0095 Slice 1 readiness gate mismatches across Coach UI and controller: disables `Retry message` (`Notice`, `Transcript`), Coach Decision answers and saved-choice retry (`CoachDecisionPanel`, `controller`), and AI-backed Plan Change / Plan Creation limit translation (`PlanChangeCards`, `AnswerCheckCard`, `LimitsStep`, `controller`) when `setupReady` is false; clears the idle recovering spinner for pending saved choices waiting for AI; enforces `setupReady => canType` and keeps failed first-launch language saves in store state; and retries failed chat launch probes on daemon recovery when no AI is configured.

- Updated dependencies [a88d2c3]
  - @enduragent/coach@0.3.7

## 0.11.1

### Patch Changes

- 89312c9: User-facing: The Calendar keeps an opened workout clear of the right edge, and week buttons pause while a panel fills the page.

  Chat QA #19b. The week grid keeps the opened workout 24 px clear of the edge fade, the pinned Training Week column gets a right divider, Set FTP docks from a 900 px Calendar page, full-width sheet content stops at 560 px, and Previous week, Today and Next week are disabled while a sheet fills the page.

- babd82e: User-facing: Calendar side panels now sit beside your week on wider windows; scroll sideways to see later days.

  Chat QA #19. The Approve, Workout, Changed in intervals.icu, Plan details and Set FTP sheets dock beside the week grid when the Calendar page is wide enough (container query on the page), and cover the page below that width. The week grid scrolls sideways inside its region with a sticky Training Week column and an edge fade, and keeps the opened workout in view.

- 4a90592: User-facing: The Coach message box now grows as you type, and Send stays off until there is something to send. Adding a 6th file now says the limit is 5 files per message and no longer blocks sending the other 5.

  The composer textarea uses `field-sizing: content` within its 40–140px bounds. Send is disabled for a blank draft with no file. Terminal admission rejections no longer block Send; only `selected` and `admitting` admissions do. Desktop main reports picked or dropped files past the 5-file limit as `message_limit` rows (up to 20 selected files per pick or drop). Unsupported-file and limit rows name the file in plain copy, the formats list sits in an info tooltip and omits images when the model cannot view them, near-zero durations show "—", and file-type icons use `--ink-2` on `--sunk`.

- 5dbf398: User-facing: Coach chat no longer gets stuck on "Loading earlier messages…", and scrolling up loads older messages even while the coach checks for new ones.

  Fixes AH-4 and AH-5 of `verify-desktop-chat-attachments-hydration`. The timeline hydrator's `load()` frees its single-flight task before it publishes, so the `ChatView` fill effect that runs inside the ready publish starts the next page, and `loadEarlier()` waits for the background `loadNewer()` poll instead of getting the poll's task back.

- 87f615c: User-facing: Coach chat now scrolls new coach cards and your sent messages into view, and stays at the newest message after you visit another page.

  The timeline hydrator's background `loadNewer()` poll now publishes change `"newer"` instead of `"append"`, so the scroll anchor follows it while the athlete is at the bottom. The anchor remembers whether the athlete follows the newest message across hidden views, snaps to the bottom when the athlete sends a message, keeps the bottom in view when the composer grows, and anchors prepends to real timeline rows.

- ea1a389: User-facing: Coach replies now show bullets, numbers and clearly marked links, and they stay formatted while the coach is still typing, so the reply no longer jumps when it finishes.

  Coach reply lists get `disc` and `decimal` markers in `--ink-2`, and links use `--brand` with an underline. The stream buffer paints through `renderCoachMarkdown` at most once per animation frame and holds back a trailing block marker with no content yet, so the streamed DOM matches the finished reply.

- 7f147ae: User-facing: In Coach chat, the "Response stopped" notice now sits right above the message box, its button says Dismiss, and Plan Change notices go away once you send your next message. The attached-file list no longer covers the conversation, "Jump to latest" no longer hides messages, and Coach shows one "Open Calendar" button.

  The renderer moves the chat `Notice` from the pinned row into `.composer-wrap`, gates `PlanChangeNotice` in `ChatView` until the next sent or queued athlete message (the paused notice stays), caps `.composer-adjacent` at `min(40vh, 320px)`, centres the Jump to latest pill on the composer border, removes the Training context panel's duplicate Open Calendar button, makes the compact context drawer one full-height `surface-2` surface, and returns focus to Delete history… when its dialog closes.

- 2f41c8c: User-facing: Plan cards in Coach chat now say plainly what each step does. Enter sends your Plan change answer, weeks that don't change fold into one line, and each history card says what happened.

  Plan creation no longer blames intervals.icu for missing rides when it isn't connected, and the Draft footer matches the Activate dialog. The interim check button reads "See changes", and the Evidence panel closes once a change leaves Pending.

- 4700374: User-facing: After you delete everything in Settings, the first message you send to the coach now shows up and gets an answer.

  Fixes TQ-6 and TQ-7 of `verify-desktop-chat-turn-queue`. The `history-erased` reducer forgets `queueRevision`, so the queue revision that restarts at 0 after Delete everything is accepted. `ConversationStore.getChatQueue()` is now a plain read, so the Delete history busy check never settles a running turn's queue claim; the engine reconciles through the new `reconcileChatQueue()` port instead.

- df8e98b: User-facing: After you stop a reply and press Retry, the new reply replaces the stopped one, so the answer no longer shows twice, even after a restart.

  The timeline keeps every attempt of a retried turn but marks a stopped attempt `retried` once a later attempt of the same turn is saved. Chat, the coach's context and the memory flush leave marked attempts out, and a retry's prompt no longer repeats the stopped attempt.

- 2d41bb7: User-facing: Until intervals.icu is connected, /sync stays in the Coach command menu but is greyed out and says to connect intervals.icu in Settings first.

  `filterSlashCommands` takes an `intervalsConnected` context and marks `/sync` disabled with `chat.commands.syncNeedsConnection` as its detail. The arrow keys, pointer, Tab and Enter skip a disabled row, and the composer sets no active option when every match is disabled.

- 4be2831: User-facing: Messages that start with a slash, like /status, now reach your coach when it runs on your Claude subscription, which needs Claude Code 2.1.248 or later. The chat command menu no longer lists /review; review a ride from its Activity review or Ride debrief card.

  The Claude Code CLI ran a leading-slash message as its own command: /status got a canned "isn't available in this environment" reply and /review ran its code-review skill, which called Bash, Read, Glob and Grep in the coach workspace. `buildQueryOptions` now sets `verbatimPrompts` and `--disable-slash-commands`, and `CLAUDE_CLI_VERSION_FLOOR` moves from 2.1.220 to 2.1.248, the first CLI that honours `verbatimPrompts`. Telegram and the CLI keep their /review command.

- e92c0b9: User-facing: On Mac and Linux, new coach chats on your Claude subscription are saved in Enduragent's own folder, not in Claude Code's shared history.

  Fixes chat QA finding 30 (2026-12-08). Coach turns and the desktop readiness checks now launch the Claude Code CLI with `CLAUDE_CONFIG_DIR=<athlete home>/claude-cli`, created with mode 0700. Session transcripts, `.claude.json` and CLI caches stay inside the Enduragent home, and `--resume` keeps working there. Sign-in credentials and the OAuth refresh lock stay in the user's Claude folder by design. Transcripts written before this change stay where they were. `CLAUDE_SECURESTORAGE_CONFIG_DIR` points sign-in back at the user's Claude folder (`""` for the default `~/.claude`, or the configured `config_dir`), so the subscription login keeps working. Version 2.1.220, the supported minimum, already reads this variable. After the upgrade, a chat whose saved session lives in the old folder rebuilds once from its history. The private working folder under the OS cache stays where it is, because the athlete-data guard from #637 forbids it inside the Enduragent home. Windows keeps the user's Claude folder for now: newer CLI builds read a Windows Credential Manager switch from that folder's `.claude.json`, so a fresh folder could hide the sign-in. That needs a check on Windows first. The npm `setup` command's one-off readiness check also still uses the default Claude folder.

- 43d3fe0: User-facing: Deleting older chat history no longer leaves a coach choice spinning with no Retry; the coach goes on with the choice you saved.

  Fixes CD-5 of `verify-desktop-chat-coach-decisions`. `historyErased()` waits for any decision action to finish, re-reads the decision, and resumes a saved choice that is still pending, like app start and Retry do.

- 007fd39: User-facing: If deleting chat history fails partway, the app now finishes it before any new coach card appears, and a ride debrief or sync problem card held back during that time shows up afterwards instead of never. After a crash during background memory upkeep, the coach no longer saves the same notes twice.

  Fixes TL-1, TL-2 and TL-3 of `verify-desktop-coach-timeline` and G1, G2 and G5 of the ADR-0093 verification (2026-12-06):

  - TL-1: `lockPausingWriters` checks `unfinishedErasure` inside the session lock. While an erase is unfinished it keeps card writes and compaction paused and retries `runImport` with backoff (5 s doubling to 5 min); the next lock that finds nothing unfinished releases every kept pause. `stop()` refuses held writes.
  - TL-2: `cutBeforeSplitPairs` also moves an older-than cut-off back to the card of every `card-resolved` receipt it keeps.
  - TL-3: `memory_write` and `ledger_append` await a `beforeWrite` that advances the flush watermark to the cut before they write (at-most-once instead of at-least-once for that window).
  - G1: a ride verdict kept while its card was refused is posted when proactive cards start and on the next sync.
  - G2: card reads (`has`, `openCard`) wait behind the erase hold, so a sync failure mid-erase posts its card after the erase.
  - G5: Delete everything while the move has failed finishes the move afterwards, so cards start.

- 823471e: User-facing: Deleting part of your chat history soon after updating no longer stops the coach from saving notes from your older chats, and no longer makes it save notes it already had.

  Fixes TL-4 of `verify-desktop-coach-timeline` (ADR-0093 option A). `repository.erase` raises `flushed_through_seq` only to just below the first kept entry in (`flushed_through_seq`, `origin_seq`) that a flush reads, instead of always to `origin_seq - 1`. `readFlushWindow` now skips migrated history up to `readLegacyFlushedThroughSeq`, the newest migrated legacy boundary above the first live entry, instead of the newest boundary at or after `origin_seq`, which Delete history moves.

- 9087c8b: User-facing: With ChatGPT sign-in, a cut-off emoji in the coach's notes is now cleaned up before it reaches ChatGPT, as it already was in your messages.

  Fixes F4 from the ADR-0093 verification. `buildRequestBody` now runs `body.instructions` through `sanitizeSurrogates`, the same cleaning user, assistant and tool text already get. This covers the base system prompt and the system messages `withSystemMessagesInInstructions` folds into it.

- 3113fa7: User-facing: If you stop a reply while the coach is renewing your ChatGPT sign-in, the coach now keeps the renewed sign-in, so the next reply no longer asks you to sign in again.

  Fixes P3-S3 from the release #1420 verification. Both Codex token readers (`refreshWithReauthConfirmation` in core, `createAccessTokenReader` in coach) no longer pass the turn's abort signal into `refreshCodexToken`. The token endpoint spends the old single-use refresh token as soon as it receives the request, so aborting the request lost the rotated token and the next turn hit `RefreshTokenReusedError`. The request now finishes (still bounded by the 30 s token timeout) and its result is saved; a turn that is already stopped never starts a refresh, and the 2 s reauth wait still ends at once on stop.

- aad7b39: User-facing: Delete history now also removes Plan Change cards and their Undo from Coach, and they stay gone after a restart. Your Plan on the Calendar does not change.

  Fixes chat QA finding 27 (2026-12-08):

  - `plan.list` reports `conversationErasedChangeIds`: the active Plan's Changes that were settled (applied, cancelled, superseded or stale) before the conversation erasure cut-off on disk. `readErasedBeforeMs` takes the latest cut-off across every `coach_timeline_erasure` row; Delete everything covers up to the moment it ran.
  - Coach drops those Changes' cards and receipts. A Change still pending at the erase stays, even once it is applied later. The Plan keeps every Change, so supporting events, Undo context and the Calendar are unchanged.
  - After a delete, the renderer clears the stale Plan Change notice, error and focus request, and rereads the Plan library alongside `historyErased()`.

- 5fe9f09: User-facing: Prevents Enduragent Desktop from showing an "Uncaught Exception: Error: write EPIPE" dialog when launched with closed stdout/stderr pipes.

  Installs an early broken-pipe error guard (`EPIPE`, `EIO`, `ERR_STREAM_DESTROYED`) on `process.stdout` and `process.stderr` in `apps/desktop/src/main/index.ts`, adds an opt-in parent-stdin EOF exit guard (`ENDURAGENT_EXIT_ON_PARENT_STDIN_EOF=1`) for test fixtures, and ensures `launchDesktopFixture()` cleans up spawned Electron processes and scratch directories on exit, `SIGTERM`, `SIGINT`, `SIGKILL`, or Playwright test timeouts.

- 937796e: User-facing: Asking the coach to change your Plan now works from the Coach chat too, and you can make a single ride easy or shorter. Asking from a workout on the Calendar now names that ride's date.

  Fixes chat QA findings 17 and 20. A new `request_plan_change` coach tool emits `plan-change-requested` with the athlete's own words, and the renderer sends them to the Plan Change check after the reply. A new `easy-ride` Plan Change intent (date, optional minutes) eases the hard ride on that date and caps its length, as a standing limit.

- 42504b5: User-facing: The sync problem card now offers Sync now once intervals.icu accepts your sign-in again, and Sign in again whenever intervals.icu rejects it. Older coach replies moved from past chats no longer start with "Started a fresh session", and Telegram chats no longer use up the desktop coach's daily memory upkeep.

  Fixes F1 (b, c), F3 and X1 of the ADR-0093 verification (2026-12-06):

  - F1: the daemon's `getRuntimeConfig` reports `credential_checked` once intervals.icu answered the credential in use since the daemon started (a 2xx, a 401, or a 403 its probe confirmed). `syncProblemNeedsSignIn` shows Sign in again for a live rejection unless the key is missing (the vault's `re-prompt` latch no longer hides it), and trusts a live "not rejected" only when the daemon checked the sign-in, or a sign-in applied on this connection. A failed sync with no answer (offline, refused, timeout) no longer counts. A card with no last good sync keeps Sign in again, because no title fits that case yet. F1 (a), the coach's own line, is unchanged.
  - F3: usage ledger lines carry an optional `chatId`; the desktop maintenance budget counts only `chatId: "desktop"` lines.
  - X1: migrated turns drop the legacy fresh-session opener (`coach.history.reset` plus a blank line, in any catalog language) when the page is read. Stored rows and search text are unchanged.
  - The e2e fake daemon now reports `credential_rejected` while a test rejects the sign-in, as the real daemon does.

- Updated dependencies [4a90592]
- Updated dependencies [2f41c8c]
- Updated dependencies [4700374]
- Updated dependencies [df8e98b]
- Updated dependencies [2d41bb7]
- Updated dependencies [4be2831]
- Updated dependencies [e92c0b9]
- Updated dependencies [9d79006]
- Updated dependencies [007fd39]
- Updated dependencies [823471e]
- Updated dependencies [3113fa7]
- Updated dependencies [aad7b39]
- Updated dependencies [984e2ee]
- Updated dependencies [937796e]
- Updated dependencies [42504b5]
  - @enduragent/i18n@0.5.5
  - @enduragent/core@0.3.7
  - @enduragent/coach@0.3.6
  - @enduragent/coach-contract@0.4.4
  - @enduragent/coach-client@0.1.14

## 0.11.0

### Minor Changes

- a2e63fb: User-facing: Making a new Plan now takes three steps and shows the Plan as you go.

  ADR-0094 slice 3. The Coach page's Plan creation card asks for a Goal, your usual week and anything to plan around, then shows a live Draft with chips for start date, hours, ride days, longest ride and FTP, quick changes, Discard and Activate Plan. The composer stays open during Plan creation. Two new usage events, `plan_creation_step_reached` and `plan_creation_week_accepted`, are listed on the privacy page and in `guides/privacy.md`; `plan_created` is counted only when a Plan is activated.

### Patch Changes

- fb17709: User-facing: On the Calendar, Plan details now sits to the left of the week arrows and Today, so the previous-week, Today and next-week buttons stay together at every window size.

  `CalendarView` renders the date stepper as one group and, when a Plan is active, puts the Plan details button before it with a divider, instead of between Today and the next-week arrow.

- da9ccd8: User-facing: The coach keeps up with long conversations without slowing your replies. Older parts of the chat are summarized in the background while you are away, so a long conversation never makes you wait, and the coach can still recall what you said weeks ago. Each reply also sees your last 14 days of training, with each ride's load, and your Plan's workouts for the next 7 days.

  ADR-0093 slice 4. A per-daemon background job compacts the desktop conversation into dated episodes (`coach_context_episode`), keeps the 6 newest turns word for word, flushes memory first and stores the flush watermark in SQLite. A new athlete message aborts the job, which runs again after the reply. After three failed summaries it writes a digest with no model call, and it makes at most 12 model calls a day, counted from the usage ledger so a restart does not reset the count. The training block lists the active Plan's workouts for the next 7 days, the same ones the Calendar shows, and each stored ride's load. Telegram and the terminal app keep their turn-time trim.

- 5f34b2b: User-facing: The coach now tells you on the Coach page when you missed yesterday's workout, with buttons to move, drop or swap it. On the first day of a new Training Week, a week review shows last week's workouts, time, load and form with a short note and next week's main workouts. If intervals.icu stops syncing or stops accepting your sign-in, a card says so and offers Sync now or Sign in again, and it turns into a one-line note once syncing works again.

  ADR-0093 slice 5b. After each sync the daemon posts the sync-problem card or its `synced-again` receipt, then the week review (written by the new week-review prompt, with a plain fallback) and the missed-workout card. Morning checks and missed-workout cards left unanswered collapse to one line once their day ends.

- 697d52b: User-facing: The coach now speaks first on the Coach page. After a ride syncs, a ride debrief shows its load, power and heart rate with a short note and a button to open the Activity review. On a day with a planned workout, a morning check shows your HRV, sleep, form and resting heart rate: Ride as planned answers it, and Make it easier puts a request in the message box for you to send. A change to one workout now shows as a short card with Approve and Not now, and each answered card shrinks to a one-line note.

  ADR-0093 slice 5a. The daemon posts `card` entries to the SQLite timeline (migration 049 records synced ride verdicts, at most three a day) and the new `answerCoachCard` call resolves them without a model turn. The renderer reads new entries after each sync, after each answer, on opening the Coach page and every 15 seconds while it is open.

- 11e4f88: User-facing: You can search your whole conversation with the coach. Press ⌘F (Ctrl+F on Windows) or the search button on the Coach page, type a few words, and move between matches with Enter or the arrows; each match is highlighted where it was said, however far back. The calendar button next to it jumps to any day you talked with your coach. The coach can now look up what you said earlier too.

  ADR-0093 slice 3. Migration 048 adds a contentless FTS5 index of the desktop timeline, filled in the same transaction as each entry and backfilled once; erased entries are never returned. New daemon calls `searchTimeline` and `listTimelineDays` reach the renderer through main and preload. The renderer can load a window around a match or a day and load newer pages below it. The engine gains a read-only `conversation_search` tool for the desktop chat; it answers "unavailable" in other chats.

- d0bda49: User-facing: The Coach page now holds your whole conversation in one timeline. Scroll up to reach your first message, with a divider for each day and each Training Week. Past chats is gone: your earlier conversations now sit in the same timeline. Settings › Conversation & time shows how many messages are kept on this computer and lets you delete history older than 90 days, older than a year, or all of it.

  ADR-0093 slice 2. The renderer reads `getTimelinePage` from the daemon's SQLite timeline and loads earlier pages as the athlete scrolls up. The new `getConversationHistory` call counts the saved messages for Settings. The archive calls, the Past chats page and its `archive` usage event are removed.

- e97f0df: User-facing: Life happened on today's workout is steadier. An action no longer closes or puts its error on a popover you opened while it ran. A tap no longer drops, brings back or replaces a change you are discussing in Main Chat, and Keep it easy no longer comes back after Undo. Once today's ride syncs, Life happened is over for today: no options, result line or Undo. In a Flexible Plan, choosing another workout for today ends Life happened for the earlier tap, so Undo can no longer put a second workout on today.

  Fixes LH-1 to LH-8 from the `verify-calendar-life-happened` skill. The renderer's `run()` ends on the popover it started from and I feel better waits while a Today action runs. A tap reads and proposes Main Chat's change again inside its own transaction, and refuses with `plan-change-refused` when it would need the intervals.icu confirm while Main Chat's change is pending. `reproposable()` leaves out Keep it easy and I feel better. A ride for today ends Life happened for today, with or without a tap, and refuses an approved tap confirm; another Plan workout on today after a tap ends it too.

- b7f362c: User-facing: Today's workout on the Calendar has Life happened: cut it to 45 minutes, skip it, or say you are tired or sick and keep the next days easy until you feel better. Each change goes to intervals.icu at once and has one-tap Undo, and Main Chat shows a one-line receipt for it.

  ADR-0094 slice 4. Tapping today's Active Plan workout opens the Life happened popover (Workout details opens the sheet the card opened before). A tap applies through the `plan.calendar` `life-happened` action; a workout edited in intervals.icu asks first and approves with replace-edits. Keep it easy and I feel better go through `plan_change.preview` and `plan_change.apply`. New usage events `life_happened_applied`, `life_happened_undone` and `keep_it_easy_decided` are listed in Settings › Privacy and in the privacy guide.

- 5036e4e: User-facing: When another app is already using the port that ChatGPT sign-in returns to, setup now asks you right away to paste the address from your browser instead of waiting two minutes first.
  User-facing: If setup cannot open a browser for ChatGPT sign-in, it tells you to copy the sign-in link instead of closing.
  User-facing: If the Telegram bot could not send you a new-version notice, it tries again at the next daily check, and chats that already got the notice do not get it twice.
  User-facing: On Windows, the Telegram bot now finds your allowed chats, so they get new-version notices and list-senders shows their conversations.
  User-facing: Your coach now learns when your intervals.icu data has gone stale, even when nothing new arrived since the last sync.
  User-facing: After your computer's clock jumps back, for example after sleep, requests to intervals.icu no longer stall until the clock catches up.

  `runCodexLogin` keeps the `callbackAvailable` flag from `onAuth` and skips the 120 s callback wait when port 1455 could not be bound, and the browser opener handles both a synchronous spawn failure and the child's async `'error'` with a `log.warn`. `notifyNpmTelegramUpdate` stores the notified chat ids per version in `update-notice.json`, written after each delivery, and still honours an old `last-notified-version` stamp for that version. `enumerateTelegramSessions` takes the platform and the known senders, and on win32 looks up the `sha256("telegram:<id>")` file names `ChatStore` writes; session line counting moved from `allowed-senders.ts` to `telegram-sessions.ts`. `fetchStreams` stops at the first `RateLimit` result and keeps the streams it already has. The run-sync skip-write compares metadata other than `last_updated` too. The shared intervals.icu request bucket measures time with `performance.now()`.

- 07365c8: User-facing: Leaving the terminal coach with /quit, /exit or Ctrl+D no longer makes its next start report a crash.
  User-facing: Lines you type or paste while the terminal coach is still answering now wait their turn and run in order, and nothing more runs after you quit.
  User-facing: If the first sync with intervals.icu fails when the coach starts, it now waits before trying again instead of retrying at once.
  User-facing: When two copies of the coach refresh your ChatGPT sign-in at the same moment, the second now uses the fresh sign-in instead of asking you to sign in again.
  User-facing: The coach no longer loses notes from a conversation that was reset or shortened, and quitting while it answers now gives it time to finish saving its notes.
  User-facing: An intervals.icu sign-in that intervals.icu just refused is no longer marked as working again by an older check, and after too many requests the coach waits the full time intervals.icu asks for.

  Fixes CLI-1 to CLI-7 from `verify-npm-cli-lifecycle`, whose nine rules now all hold as permanent guards. The CLI `close` handler calls `markCleanShutdown` after `closeRuntime` and the catalog shutdown, and `rl.on("line")` chains each line on `lineQueue`, dropping queued lines and prompts once readline closes. `Scheduler.start()` latches `started` and waits `intervalMs` when `.scheduler.json` is missing or already due. `refreshWithReauthConfirmation` adopts a disk token another process rotated. Recovery flushes RAM plus the archive tail after RAM's last message (`archiveMessagesAfter`), `flushNewMessages` marks only persisted history and advances past the user line after `appendTurn`, and `recoverIntent` finishes as flush-pending. `applyProbe` keeps a newer 401, 429 windows take `Math.max`, and `drainSessionLocks` loops until no new tail is chained.

- 196cd9e: User-facing: Your conversation with the coach now keeps going from day to day. It no longer starts over each morning, so the coach still has yesterday's talk. New chat and Settings › Reset conversation are gone, and the Chat page is now called Coach.

  ADR-0093 slice 1. The engine skips the stale-reset branch for chat id `desktop`; Telegram and the terminal app still reset daily. The daemon no longer lets the renderer call `resetSession` or `hasSession`. The renderer loses New chat, its dialog, Settings › Danger, the desktop `/start`, the session probe and every reset state. The desktop stops sending `conversation_started`; the Telegram bot the app runs still sends it, so the in-app privacy list now names it under the bot. Past chats stays and still lists conversations archived before this release.

- f3f5d91: User-facing: Plan creation no longer leaves a stuck Activate dialog, mixes up your limits when the card changes while they are read, keeps saving answers after the coach rejects one, or brings back a Plan you discarded. You can't change a step or discard while your typed limits are being read, and /plan does nothing while a Plan creation dialog or a Plan change check is open.

  Fixes all six findings of `verify-desktop-chat-plan-creation`. `openActivate()` re-checks the draft after `plan.list`, `readLimits()` drops a reply for a replaced Limits editor, `drainCommands()` clears the queue on a rejected command, `install()` forgets a lost `startCommandId`, `edit()` and `openDiscard()` refuse while a write or a limits read is in flight, and `openPlanCreation()` refuses while `planCreationFlow.blocksWork()` or `pendingChangeCheck()` is set.

- 827a43b: User-facing: Plan creation now shows a ride-time limit under an hour in minutes, like 45 min, instead of 0 h 45. A longest ride under an hour from your intervals.icu history reads the same way.

  Plan creation's `hours()` text helper returns the shared `chat.card.duration.minutes` message below 60 minutes. Limit chips, the Draft's Limits answer and the usual week's history lines all use it; no catalog changes.

- b3ac851: User-facing: If a race you picked moves in intervals.icu before you finish your Plan, the Draft now uses the new date and says it changed.

  Fixes local issue 472. Reading the Plan creation card now matches each stored race to the synced race with the same intervals.icu id and takes its current name, date and priority, so the Draft rebuilds and `plan_creation.activate` returns `draft-changed` for a moved race. New creations store the intervals.icu id with each race; races without one, and races intervals.icu no longer lists, keep their stored values.

- cde53f8: User-facing: If your config.yaml sets data_dir, the add-sender, remove-sender and list-senders commands and setup now use that folder, the one the running Telegram bot reads, so removing someone really ends their access.
  User-facing: Two commands that change the bot's allowed senders at the same moment can no longer undo each other's change.
  User-facing: A failed save of the allowed senders no longer locks everyone out of the Telegram bot until it restarts, and add-sender now finishes an interrupted reset instead of refusing.
  User-facing: The desktop app can reset or reconnect its Telegram bot even when the saved list of allowed senders is damaged.
  User-facing: remove-sender no longer locks out an owner you set through an environment variable when no sender list is saved yet, and no longer fails on an older sender list.
  User-facing: When the bot asks for your pairing code, it now shows the code only once Telegram is ready for it, so a code you send right away is no longer lost, and the bot no longer trips over its own pairing step when it starts.
  User-facing: Pressing Ctrl+C while the bot waits for your pairing code now skips pairing and starts the bot, as the prompt says, and the prompt shows the real waiting time. Closing the input at the "save this as the owner?" question now answers no at once instead of waiting five minutes.
  User-facing: If setup fails or you press Ctrl+C after it saved your settings, it no longer offers to delete keys in 1Password or Keychain that your settings now use. If you choose not to overwrite your settings, setup lists the new keys it created so you can delete them.

  Fixes ACC-1, ACC-2, ACC-3, ACC-4, ACC-5 and ACC-7 from the `verify-telegram-access-capture` TLA+ models, whose nine rules now all hold as permanent guards. A lock that vanishes before inspection is retried, and only the holder of an exclusive reclaim claim named after the exact stale lock content may unlink it. Claims are written to a temp and linked into place, so a crash never leaves an empty claim behind. The in-memory access fence is marked after the marker is written and lifts once another process replaced the allowlist and removed the marker. Recovery reads treat a corrupt file as absent, and `addSender` recovers a pending fence. The CLI and setup resolve `configuredDataDir()`. `captureAndPersistOperator` prints the code in `onStart`, awaits a caught `bot.stop()`, and reports `skipped` and `polling-failed`. Setup clears `ctx.createdThisRun` once `config.yaml` is committed.

- aa79180: User-facing: In the Telegram bot, only the bot owner can run /update now. Anyone else is told that only the owner can install updates.
  User-facing: If /update fails to install, the bot now tells you and gives you the command to run yourself, then shuts down cleanly instead of going silent. A successful update also shuts the bot down cleanly.
  User-facing: If you remove someone from the bot's allowed senders, they no longer get replies to messages they sent just before you removed them.

  Fixes TG-1 and ACC-6 from the verify-telegram-runtime and verify-telegram-access-capture TLA+ models, which now guard both. `/update` checks `isPrimaryOperator`, and its install chain ends in a new `release.shutdown()` host seam wired to `makeBotShutdown`; `selfUpdate()` no longer calls `process.exit(0)`. `runTurn` re-reads the allowlist through a new `authorization.isAllowedSender` before `engine.chat`, before an error reply and before delivering the answer.

- 57b97da: User-facing: While /sync talks to intervals.icu, the Telegram bot keeps answering your other messages and buttons.
  User-facing: A message you send just before /start still gets its answer first. Messages you send while /start is running go to the new conversation, and buttons from before /start do nothing, even if you tap them while it is still running.
  User-facing: If approving a workout change or confirming an action from a Telegram button fails, the bot now tells you, and tapping a workout button twice no longer applies the change twice.
  User-facing: Typing resend in Telegram now also re-sends a confirmation you have not answered yet.
  User-facing: Messages that reach the bot while it is stopping are no longer lost. Telegram sends them again when the bot starts.
  User-facing: The desktop app no longer shows the Telegram bot as working while Telegram is refusing its requests.
  User-facing: When you connect a Telegram bot, the app stops waiting after 15 seconds if Telegram does not answer, and a mistyped bot token is reported as invalid.
  User-facing: If the bot cannot save your language choice, the language button no longer keeps spinning, and choosing Automatic always brings back the command menu in your language.

  Fixes TG-2 to TG-7 from `verify-telegram-runtime`, whose eleven rules now all hold as permanent guards. `getUpdates` health checks `result.ok`; a sealed generation drops the rest of grammY's batch before `dispatchNewUpdates`; offsets run before the slash flush; `flushBufferedChat` runs in `buf.scope`; `stopPolling` shares one in-flight stop and `stopCurrentGeneration` marks stopped inside tracked work; `release()` keeps `#current`; `makeBotShutdown` runs cleanup after a failed stop. `/start` and `/sync` run in `dispatch()`, `/start` holds the engine-start slot through reset, discard and clear, and `wc:`/`cg:` taps queue behind it. `runTurn` claims its engine-start slot before the sender check.

- 5eb46b2: User-facing: Helper text across the desktop app is now one short, plain sentence. Extra detail, such as what happens when you replace or end a Plan, sits behind an ⓘ button you can hover, click, or reach with the keyboard.

  User-facing: The Telegram color palette in Settings is now called Sky Blue. Its colors and your choice stay the same.

  Rewrites 86 desktop strings and adds 8 ⓘ strings in all 17 catalogs, and moves to `@enduragent/ui` 0.4.0, whose `InfoTooltip` replaces the onboarding-only `InfoTip`. `pnpm check:ui-copy` now runs in `pnpm check` and fails a desktop string with more than two sentences, more than 160 characters, a sentence over 18 words, or an engineering word such as "Change Set". The rules are in `guides/ui-copy-standard.md`.

- 7a187e0: User-facing: When a workout change cannot be checked or is blocked, the coach now shows it once with a Cancel button, instead of repeating the error after every message and refusing new workout changes until a restart.
  User-facing: If the coach fails while revising a workout proposal you already had, your earlier proposal stays as it was, and a new set of workouts no longer lists changes from an earlier set that was dropped.
  User-facing: Sending /start in Telegram now clears old workout proposals and confirmation buttons, so tapping a button from the old conversation does nothing.
  User-facing: In the terminal, answering the coach with "yes" or "no" no longer approves or cancels calendar changes. Type approve, retry or cancel instead.
  User-facing: If a workout delete went through but its reply was lost, the coach now sees after a restart that the workout is gone and lets you carry on. A restart right after the last workout was saved no longer offers an empty retry.

  Fixes WCS-1, WCS-2, WCS-3, WCS-4, WCS-5, WCS-6 and WCS-8 from `verify-workout-change-sets`, whose ten rules now all hold as permanent guards. Blocked and uncertain records get a delivery handle and a cancel-only `dismiss` control. Staged revisions keep the prior active proposal and `rollback()` restores it on abandon or restart. A fresh set retains receipts only from an active proposal. Recovery completes a `preflighting` record with nothing pending, records an absent delete as `observed-desired-state`, and preflight drift during a retry stays `retry-ready`. Telegram `/start` calls `WorkoutChangeSets.discard()` and the new `ConfirmationGate.clear()` after a successful reset. Terminal approval drops bare y/yes/n/no and clears a stale control.

- Updated dependencies [da9ccd8]
- Updated dependencies [5f34b2b]
- Updated dependencies [697d52b]
- Updated dependencies [11e4f88]
- Updated dependencies [d0bda49]
- Updated dependencies [e97f0df]
- Updated dependencies [b7f362c]
- Updated dependencies [5036e4e]
- Updated dependencies [07365c8]
- Updated dependencies [196cd9e]
- Updated dependencies [b3ac851]
- Updated dependencies [cde53f8]
- Updated dependencies [aa79180]
- Updated dependencies [57b97da]
- Updated dependencies [5eb46b2]
- Updated dependencies [7a187e0]
  - @enduragent/coach@0.3.5
  - @enduragent/core@0.3.6
  - @enduragent/coach-contract@0.4.3
  - @enduragent/i18n@0.5.4
  - @enduragent/coach-client@0.1.13

## 0.10.1

### Patch Changes

- @enduragent/coach@0.3.4
- @enduragent/core@0.3.5

## 0.10.0

### Minor Changes

- e1752b6: User-facing: Enduragent on your computer now sends anonymous usage data, like which pages you open, and tells you so once in setup or above Chat. It never sends your messages, Plan, rides or keys, and you can turn it off any time in Settings › Privacy.

  Wires ADR-0091 usage events into the desktop app. Main owns the notice state, records `app_opened`, validates every renderer event against an allowlist and the catalog schemas, and passes the resolved endpoint to the coach process, which records `coach_reply_finished` per turn as `desktop` or `telegram-desktop`. The renderer records page, connection, conversation, Plan and Activity review events, plus `telegram_bot_connected` when Settings › Telegram saves a bot token, `telegram_paired` when a pending pairing code turns into a paired user (once per code) and `telegram_disconnected` when Remove deletes the bot (the on/off switch is not a disconnect), shows the setup line, the one-time notice card with an 8-second Undo, and the new Settings › Privacy section with a switch that locks off under `ENDURAGENT_TELEMETRY=0`, `DO_NOT_TRACK=1` or CI. Nothing is sent before the notice is answered or closed, and held events are dropped when sharing turns off. With `ENDURAGENT_NO_USAGE_PING=1` the off lines say the daily check-in is off too instead of claiming one. Unofficial builds, tests and dev runs send nothing unless a loopback fixture endpoint is set. Settings › Privacy's What we send list names the Telegram counts (connecting, pairing or removing a bot, and which bot commands are used, never what follows them), matching the privacy guide.

### Patch Changes

- 129aee6: User-facing: If the app's stored copy of a ride you attached in Chat goes missing, Retry on that message now uses the ride that was already imported instead of failing.

  The startup attachment check fails an attachment whose stored file is missing only while the attachment is still in flight. Attachments that are already `imported` or `sent` keep their status, because the status table treats `sent` as terminal and an imported ride no longer needs its file.

- 8580524: User-facing: If the connection drops during the sync that starts after you confirm an FTP, Enduragent now checks that sync again by itself once it reconnects, so Training and the sidebar catch up without pressing Sync now.

  The sync coordinator's quiet run is now one union (`none`, `started`, `interrupted`). A quiet sync that ends indeterminate still shows what the sidebar showed before it, and is now marked interrupted, so the next connection asks the coach again quietly, on the same waits as the re-ask after a shown dropped-connection failure. A quiet sync the coach answered with a failure is not asked again, and any new sync clears the mark.

- 7c808a6: User-facing: If Telegram cannot restart right away when your computer wakes up, Enduragent now keeps trying until it works, so your coach answers Telegram messages again without another sleep or a restart.

  When the resume of Telegram polling after a wake fails, the Telegram power lifecycle retries it after 1 second, doubling the wait up to one minute, until the coach accepts it. A new sleep or quitting the app ends the retries, and a resume that finds Telegram turned off counts as done. The polling hold is now one state (`released`, `held`, `retrying`) changed through one function.

- a33dc8f: User-facing: While Plan creation holds Chat, Retry on a message that didn't go through is now shown as unavailable, with a line that says what to do: finish the Plan questions or choose Later, or finish checking your Plan answer. Before, Retry looked ready but did nothing.

  The chat surface gains `retryWaitsForPlan` (`"question" | "correction" | null`), computed in the chat view adapter from the same Plan creation lock that disables the composer, in the same order as the composer placeholder. The Retry button in the notice and the Retry icon on the failed message are disabled while it holds, and each shows `chat.notice.retryAfterPlanQuestions` or `chat.notice.retryAfterPlanCorrection`. The controller's refusal is unchanged.

- 0091c07: User-facing: While the coach works on a message you sent in Chat, the message now shows once, in the conversation. Before, it could also stay under "Queued messages" with a Remove button until the coach started answering.

  The drain's `submit` now carries the queue ids it is sending, and the Chat adapter hides those ids from the strip while that turn is streaming. A refused or failed send ends streaming, so the message shows under Queued messages again, as before. A send stopped before the coach starts still waits for its turn and then goes to retry, as before; it does not come back to Queued messages. The queue itself still drops the item only on `turn-start`.

- c4d6ab1: User-facing: If the coach can't stop a reply the first time you press Stop, pressing Stop again now stops it.

  `sendStopRequest` now treats a `stopChat` answer of `{ stopped: false }` like a failed call and clears the sent flag, so the next Stop press sends `stopChat` again. Failed and timed-out stop calls already did this.

- Updated dependencies [e1752b6]
- Updated dependencies [a33dc8f]
- Updated dependencies [7e25b6a]
  - @enduragent/core@0.3.4
  - @enduragent/coach@0.3.3
  - @enduragent/i18n@0.5.3
  - @enduragent/coach-contract@0.4.2
  - @enduragent/coach-client@0.1.12

## 0.9.2

### Patch Changes

- fb19d93: User-facing: You can now chat with your coach and open Settings while ride files are importing. Before, a ride import that took longer than 30 seconds could make the chat say it couldn't reach the coach.

  A ride file import no longer holds the store lane while it reads and decodes its files. `importFiles` reads and decodes the files one at a time with the store lane free, then takes the lane back for the unchanged store work and reuses a decoded file only when its SHA-256 and the repair settings still match. The import keeps the window lane for its whole run, so syncs and other ride imports still wait for it.

- 239c237: User-facing: When the coach hits a problem but still sends you its reply, Chat no longer keeps a red error banner beside that reply.

  The turn reducer's `complete` case now clears `activeTurn.error`, so the Chat notice reads no error once a reply with final text completes. A send that fails with no reply still ends through `fail` and keeps its red alert.

- d376ad6: User-facing: Before you sign in to intervals.icu, the app now says what it reads, what it writes, what it sends to the AI that powers your coach, and how to disconnect, with a link to the privacy policy.
  User-facing: The desktop app no longer syncs with a pasted intervals.icu API key. Sign in with intervals.icu once to keep syncing; your rides, Plans, reviews and notes stay on your computer.

  Desktop retires stored intervals.icu values that are not `intervals-oauth:` sign-ins: the credential vault keeps them stored with a new `retired` runtime state, never applies them to the Coach on launch, replay or retry, and refuses to activate one; the generic credential write IPC refuses a pasted key for the `intervals-icu` slot. Completing the browser sign-in replaces the stored value. The CLI and Telegram bot `config.yaml` and `INTERVALS_API_KEY` paths are unchanged.

  Every "Sign in" and "Sign in again" entry point (Settings row, sidebar sync chip, Activity review notice, FTP and Approve notices) now opens the Settings sign-in panel, which shows the disclosure above the Sign in button, instead of starting the browser sign-in directly. The sidebar chip and Activity review show a calm pasted-key notice in place of the sync failure.

  Every intervals.icu client built by `@enduragent/core` (sync, abortable reference reads and chat tools) now shares a per-credential Retry-After gate: after a 429, requests for that credential get a local 429 with the remaining wait until the Retry-After (seconds or HTTP date, 10 seconds when absent, at most one hour) passes. The CLI and Telegram bot use the same clients, so they wait out a Retry-After too.

- 7932c09: User-facing: If your AI model was failing when you started a new conversation, the coach now still saves what you told it to its memory once the model works again, even after a restart or a change of AI model.

  When the memory save before an explicit reset fails, `resetSession` now passes `{ flushPending: true }` to `resetConversation`, which writes the same `.flush-pending.<archive>` marker the automatic stale reset already writes. The next turn's existing recovery flush reads that marker, so the save survives a new `CoachAgent` (app restart or Settings change). A reset whose save succeeded writes no marker.

- 5acbf8e: User-facing: If the app window goes blank because its page crashed, opening the window again from the Dock, the tray or the Start menu now brings the app back instead of the same blank window.

  When the main window is reopened and its web contents report a crashed renderer, `mainWindow.show()` reloads the page through `reloadRenderer` for the ready Coach generation. If the reload is refused, the window is destroyed so the same call builds a new one. While the Coach is not ready, the crashed window is left for the Coach recovery reload or the next reopen.

- 4d728f6: User-facing: If the app could not read your units when it opened, it now reads them again the next time it refreshes your training, so imperial units no longer show as metric for the rest of the session.

  Any failed units read or save now leaves the training context controller's `UnitsRead` in `failed`, and the next `refresh()` reads the units again. Only a dropped connection or a protocol fault reconnects first; a timeout or a coach error reads on the same connection.

- Updated dependencies [fb19d93]
- Updated dependencies [d376ad6]
- Updated dependencies [7932c09]
  - @enduragent/coach@0.3.2
  - @enduragent/core@0.3.3
  - @enduragent/i18n@0.5.2

## 0.9.1

### Patch Changes

- 0c3cd9e: User-facing: When a button such as "Ask the coach about this ride" or "Plan a 20-minute test" adds its question to a message you already started in Chat, the chat box now shows the new question with the cursor after it, ready for you to type, and Chat shows its latest message. Before, the box showed only the start of your earlier message and hid the new question.
  User-facing: If a Plan change was still waiting for you to apply or cancel it when you reopened the app, a question from "Ask the coach about this ride" now goes to your coach in Chat. Before, it was taken as a new Plan change request and answered with "I could not use that answer".

  Every button that prepares a Chat draft goes through `composerPrefill`. ChatView now counts each prefill and, once Chat is the active view, scrolls the transcript to its end and calls the composer's new `revealEnd()`: focus, caret at the end, and the textarea scrolled to its end. Chat is display:none until the view switches, so the reveal waits for `activeView === "chat"`. The append and clean Plan-change draft rules are unchanged.

  Activity review's `askCoach` (ride Ask, Plan a 20-minute test, the Next card's asks) now also closes Plan-change routing when a Change is pending in the library, not only when `textRouting` is set. After a relaunch the chat controller routes typed text to a pending Change implicitly, so the old guard let the ride question become a `plan_change.preview` text request.

- 7113262: User-facing: When you keep your own steps for a workout you changed in intervals.icu, its card on the Calendar no longer lists the Plan's old steps. If your new steps keep the same total time, the Plan still keeps its steps, so "Put the Plan's version back" sends them to intervals.icu again.

  Keep your version now remembers, on the copy's baseline, what intervals.icu held right after the app's last write (`planReadBack`). Every app write to an athlete-owned copy stamps it, and a Keep on a Plan-owned copy takes it from that copy's read-back; a copy kept before this release has none and shows the steps as before. The Calendar card leaves out the Plan's steps, FTP line, load, zone and "Why this workout" while the kept intervals.icu description differs from that read-back (both read back from intervals.icu, so its own formatting never counts as an edit). The Plan Workout itself is unchanged: a steps-only Keep still records no Plan Change, a rename or move kept on its own keeps the steps on the card, and the next write of the Plan's version (Put back, or an approved coach change flagged to replace the kept edit) shows them again. A steps edit that also changes the workout's length is kept as a length change, as before, and drops the Plan's steps.

- 34481b8: User-facing: Opening a workout from Chat or Activity review no longer opens its card on top of another Calendar sheet, after you leave the Calendar, or after you move to another week while the Calendar loads. On Activity review, a ride whose file arrives while it is still loading now shows its Planned against done from the file.

  A pending Open workout request is cancelled when the athlete opens Plan details, Changed in intervals.icu, Move, Approve or another workout, leaves the Calendar, or clicks Previous, Next, Today or a Season strip week. A ride detail refresh during its first read now reads the ride again instead of being dropped.

- 18a737a: User-facing: Clicking a ride on the Calendar now opens that ride in Activity review. You can also reach it with Tab and open it with Enter.

  Calendar ride tiles (rides with no Plan, and extra rides next to a Plan) were plain `div`s with no handler. They are now buttons when Activity review lists the ride (the last 120 days), styled like the workout cards (`CARD` + `OPENS`). They have a new screen-reader label, `plan.calendar.activity.open`, in all 16 languages. Clicking one calls the new `activityReviewActions.openRide(activityId)`, which switches to Activity review and opens it on that ride (`controller.open(activityId)`), without first selecting and reading another ride.

- 9d9f7b3: User-facing: After you press Sync on the Calendar, workouts you edited, moved or deleted in intervals.icu now show as changed right away, without leaving the Calendar and coming back.

  A sync starts the calendar drain without waiting for it, so the Calendar's post-sync refresh read the store before the drain had recorded the intervals.icu changes, and nothing read it again. The `plan.calendar` read takes a new optional `afterSync: true`; with it, the read waits up to 10 seconds for a drain that is already running, and it never starts one. The renderer sends it only for the refresh after a sync, and only when the Calendar is already on screen, so opening the page, moving weeks and Try again never wait.

- 7216063: User-facing: In a new Plan's Draft, each week now lists its workouts in date order, so a race no longer appears above the rides earlier in its week.

  `buildCreationDraft` pushed the pinned Event before the weekly templates and never sorted. Each week's workouts are now sorted by date just before the week is stored; workouts without a date (flexible Plans) keep their template order after the dated ones. Which workouts are generated, their dates and minutes are unchanged.

- af93213: User-facing: After a sync brings a new FTP from intervals.icu, editing your FTP answer in Plan creation now shows the new FTP. On Activity review, the FTP history sheet no longer shows an earlier FTP while it opens, no longer comes back open after you leave the page, no longer brings back your old FTP and the coach's proposal when a sync runs while you set a new one, and says "Your FTP in intervals.icu is now …" only while that is still your FTP.

  A sync now rereads Plan creation whenever the FTP question is open or already answered. The FTP sheet waits for a fresh read before showing anything and says when that read fails, while Next on the page keeps the earlier read. The sheet closes when the athlete leaves or returns to Activity review, holds background reads until an answer lands and then reads once, and clears its notice when the FTP history changes, so the rides list is read again.

- 3fde261: User-facing: Signing in to intervals.icu with the browser now lets the app change your FTP, so Set on FTP history and the first Approve of a Plan can set it. If you signed in before this version, the app says intervals.icu did not let it change your FTP and offers Sign in again, instead of saying intervals.icu did not answer or is not connected.

  The browser sign-in asked intervals.icu for `SETTINGS:READ`, so every `PUT /athlete/{id}/sport-settings/{id}` from One FTP and from the Plan's start FTP came back 403. `INTERVALS_OAUTH_SCOPE` in `@enduragent/core` now asks for `SETTINGS:WRITE` and is the only scope the desktop sends, acceptance sign-ins included. A contract test lists every non-GET intervals.icu call in the source with the scope it needs and fails when a new one appears or the scope does not grant it. The sport-settings port reports its credential kind; a 403 on the FTP write with a browser sign-in is the new `not-allowed` outcome on `ftp.confirm` and the new `not-allowed` start-FTP failure on Approve. An API key keeps `unavailable` and `signed-out`. The FTP history notice shows a Sign in again button and the Approve sheet shows Sign in again instead of Retry; both open Settings and start the same browser sign-in as the sidebar. The test fakes for intervals.icu sport settings now refuse a write the grant does not allow.

- 599edd0: User-facing: Page headers in narrow desktop windows now stay on a single row so buttons like Show in calendar stay fully visible instead of stacking or getting cut off.

  Desktop pages now share a single-row 52 px header where the title and action buttons never wrap, and the subtitle truncates on one line and visually hides below 7rem (112 px) while keeping its full text in the page region's accessible description.

- 3913ace: User-facing: Plan Changes no longer say they are paused right after a sync just because you have not ridden for a day or more, and a workout you skipped now shows Missed after the next sync instead of staying "Not synced yet" until your next ride.

  The last successful intervals.icu sync is now read from the reference capture's coverage commit (`training_history_coverage_commit`, `authority_kind = 'reference-capture'`, stamped with the capture's start time), not from the newest activity snapshot's `archive_epoch_s`, which is the ride's start time. Both the Plan Change pause (ADR-0051, 24 hours since the last successful sync) and the calendar's Missed / "Not synced yet" (ADR-0050, a sync that started after the day ended) read it. Activity review's "Last checked" reads the same value.

- be94a06: User-facing: Asking your coach in Chat for a training plan, in any words, now opens the same Plan questions as /plan instead of a plan written into the chat that was never saved.
  User-facing: "Start a Plan in Chat" on the Calendar now opens the first Plan question straight away.
  User-facing: "Apply to Plan" now sends the change to intervals.icu straight away and then says whether intervals.icu has it, gets it with a later week, does not have it yet, did not need to change, or is not connected.

  The coach hosted by the desktop app (desktop Chat, and the Telegram and CLI chats it serves) runs with a desktop sport: the legacy `plan_save`, `plan_load`, `build_plan_skeleton` and `get_sample_week` tools are left out, the soul and skills point plan requests at a new `start_plan_creation` tool, and that tool starts Plan creation through `plan_creation.start` and emits a `plan-creation-opened` turn event that the renderer answers by opening the Plan creation card. Outside desktop Chat the tool answers that Plans are made in the desktop app. The shared cycling coach used by the npm bot and CLI is unchanged.

  `plan_change.apply` (and Approve on a card over a kept intervals.icu edit) now kicks the calendar drain, waits up to 10 seconds for it, and returns an `intervals` state (`written`, `written-later-weeks`, `later-weeks`, `waiting`, `not-connected`, `unchanged`) that picks the notice. Workouts the athlete owns in intervals.icu are neutral, removed workouts count only when this change removed them, and a failed read after a committed apply reports `waiting`. The RPC boundary now types the apply result as `PlanChangeRpcOperations`. Protocol version 41.

- c2f58d9: User-facing: A new Plan's Draft now follows your answers. It uses the days you can ride, stays within your weekly hours, builds your long ride up to your longest ride, adds easier weeks, eases off before your race and plans nothing after race day.

  `buildCreationDraft` filled every week with the same three 45, 60 and 100 minute templates, whatever the athlete answered. It now asks `plan-builder.ts` for the week-by-week periodization (`periodizedWeeks`: the skeleton's phases and volume multipliers, plus build/recovery weeks at the experience ratio and a one-week race taper) and shapes each week in `creation-week-sessions.ts`: the long ride on the longest available day, scaled to the longest-ride answer; hard sessions on days away from it; the rest spread over the remaining usable days; every week within the weekly hours. A week has at most 5 rides, never more than the days available, so a Supporting Event can still be added on any day. The FTP test takes its day first and counts as one of the week's hard sessions. Race week and flexible taper weeks keep sessions to 45 minutes or less with no long ride, and no day on or after the race gets a session besides the race. The Draft's `builderVersion` is now 5.

- 0b75ad8: User-facing: After you end a Plan, the Calendar says how many workouts were removed from intervals.icu and how many you kept, and shows the kept ones on their days. The workout card's coach button now reads "Ask the coach to change your Plan" and starts a request about that weekday's rides.

  The End cleanup now stores its counts on its `plan_reconciliation_job` (migration 046: `removed_workouts`, `kept_workouts`). Each try adds the events it deleted, so a retry after a partial failure still reports the full number, and the verified try records how many copies it released as the athlete's own. A released copy now remembers the day, name and length intervals.icu held (`lastSeen`), and the Calendar read returns `endedPlan` (counts once the cleanup is verified, plus the kept workouts in range) while the latest closed Plan was ended and no Plan is active. The workout card's draft names the weekday ("Please change my Thursday rides:") so the request fits the Plan Change grammar's weekday changes; the grammar itself is unchanged.

- 1840641: User-facing: When you start a Plan in Chat, the first question now lists your upcoming races from intervals.icu, nearest first, so you can pick one as the Plan's goal instead of typing its name and date.

  Production wired `plan_creation.start`'s `GoalEventCandidateSource` to an empty list since Plan-in-Chat Slice 1 (#873). The new `createGoalEventCandidateSource` reads the same synced-race source as Supporting Event candidates (`RACE_A`/`RACE_B`/`RACE_C` in `latest.json`, empty without a saved intervals.icu sign-in), keeps races on or after today in the athlete's timezone, sorts them by date, then name, then intervals.icu id, and labels each "Intervals.icu event"; Plan creation keeps the first ten. Candidates are captured when a creation starts, so a creation started before this change still shows none until it is discarded. Choosing a race still makes the Plan's own race Plan Workout, which goes to intervals.icu as a one-hour workout next to the athlete's race event; the decided race-event mirror change removes that.

- 6f20e0d: User-facing: If you asked the coach to change a workout and then replace or end your Plan before sending it, Chat now drops that unsent change request and brings back what you were typing before, the same as pressing Cancel.

  Replace Plan (`detailsActions.replace`) and End Plan (`ended`) in `calendar/wiring.ts` now call `leavePlanChange`, which closes Plan Change mode with `closePlanChange()` unless the request is being sent or a check is pending. Before, Replace opened Plan creation with the change request still under the Plan Change strip, and Send after Later asked for a Plan Change on the Plan being replaced. The `verify-calendar-wiring` calendar-sheets model gains the `UnsentChangeDroppedOnReplaceOrEnd` rule.

- c5772a1: User-facing: Activity review shows a ride's average power from intervals.icu, and the coach's verdict now reads it. Before, average power always said "Not recorded", and a verdict could say no power was recorded for a ride with power.

  The training-history reader took a ride's average power from `average_watts` and its energy from `kj`. intervals.icu's activities endpoint sends neither: it sends `icu_average_watts` and `icu_joules`. The reader now prefers `icu_average_watts` and `icu_joules / 1000`, and falls back to `average_watts` and `kj` for payloads that carry only those. `ActivitySchema` now declares `icu_average_watts` and `icu_joules`. The coach's training-history tool gets the same average power and energy.

- d7eec5f: User-facing: Activity review keeps a ride's weighted average power, time in power zones and FTP once the app has downloaded the ride's file from intervals.icu. Before, as soon as the file arrived they showed "Not recorded", and the FTP line showed today's FTP or none instead of the FTP intervals.icu used for that ride.

  The coach reads intervals.icu's own numbers for a ride (`icu_weighted_avg_watts`, `icu_zone_times`, `icu_hr_zone_times`, `icu_ftp`) from the current revision of the session's intervals.icu source record instead of `session.summary_json`. A FIT file outranks intervals.icu in the merge, so once it lands the session's summary is the file's own (`{"developer_fields":[],"trigger":null}`) and the intervals.icu numbers were lost. Reading the source record also repairs stores that already merged files, with no re-import. A session with two intervals.icu records reads the one the merge ranks first, as `summary_json` did before the file.

- 3ee5d21: User-facing: A ride you delete on intervals.icu now disappears from the app, with its verdict and note, once a sync confirms it is gone; deleting many at once can take a few syncs, and the verdict and note stay in your saved data and export. A ride you typed in again shows once, a ride you moved to another date stays on that date, and rides older than 84 days stay.

  Each sync's reference capture lists intervals.icu activities for its 84-day window in one request. `inventoryActivityWindow` calls that list complete only when it is an array and every row carries an id. When it is complete, `capture.ts` calls `reconcileConfirmedWindow` as its last store step, after the import and the store transaction. It reads the stored intervals.icu records dated in the window (`session.local_date_key`) that the list no longer has (`missingFromUpstreamList`, `missingFromList`), and asks `GET /api/v1/activity/{id}` about at most `MAX_ACTIVITY_CHECKS` (8) of them (`activityChecks`, which starts at a record picked from a hash of the capture time, so records whose checks keep failing do not hold back the same others every sync); the rest wait for a later sync (`upstream_window_checks_deferred`). Only a 404 JSON answer `{"status":404,"error":"Activity <id> not found"}` for that same id counts as deleted. The reconcile (`reconcileUpstreamWindow`) takes those ids as an explicit `deletedExternalIds` set, and `planRetirement` retires only missing records in that set, with a row in the new `source_record_retirement` table (migration 045). There is no empty-list or mass-retirement guard: deleting every ride in the window, or most of it, leaves over one or more syncs. A 200 answer for that id keeps the record and imports the activity on its current date (`landPresentRides`); an answer that cannot be stored keeps the record on its old date (`upstream_window_moved_ride_not_stored`). Any other status or a 404 of another shape keeps that record for this sync and asking goes on with the next id; a 429, a request error, a timeout or the request budget keeps the record and stops asking (`upstream_window_retirement_unconfirmed`). The check reserves the 4 requests the analytics curves need before it asks, so it never starves `refreshCurves`. A reconcile that throws is caught (`upstream_window_reconcile_failed`, with the error name only): deleted rides stay for this sync, and the capture, its sidecars and its manifest still complete. Any import that carries a retired id (a capture list, a platform record from the history audit, or bulk FIT evidence for that id) deletes its retirement in that import's own rebuild; a local file with the same bytes is not such an answer. A reconcile that changes anything runs the global replan, which leaves retired records, and bulk FIT files whose every id is retired, out of the derived rows. Every rebuild and every import (`importArtifactsSettlingRides`) then settles ride state by candidate: live rides are placed first, and a ride whose key changed takes its verdict, note and plan match to its new key when no other ride keeps or claims it; a ride that left loses its file reads and plan match, so the planned workout can be matched again, and its verdict and note are kept aside in the new `parked_ride_review` table with its candidates, never deleted. A kept-aside note lands only on a key no live ride keeps or claims and that holds no rows, the latest kept-aside note first (`landingParkedReviews`), so it never hides the note on a ride intervals.icu still lists. A deleted ride's file uploaded again in the same sync takes its verdict and note. Every later rebuild honours the retirement table, and an import that carries a retired id, or a file with a retired file's bytes, takes the full rebuild. The global replan module is split into source rows, caches, orphan reports, cluster planning and materialize modules. The `verify-intervals-sync-model` skill gains a `RideRetirement` TLA+ model with ten rules.

- 1840641: The reference sync's one `events.list` call now reaches `FUTURE_RACE_WINDOW_DAYS` (365) days ahead instead of 28. `planned_workouts` keeps `WORKOUT` rows to the next 28 days as before and `RACE_A`/`RACE_B`/`RACE_C` rows to the next 365, so the synced-race source behind Plan goal candidates and Supporting Event sources holds races a Plan can build toward. The sync makes no extra request; the events response can be larger. The Plan-goal changeset carries the athlete-facing note.
- 5793f1d: User-facing: A ride you typed into intervals.icu by hand, with only a time and a distance, no longer makes every sync stop with "Sync needs attention". Activity review shows that ride with its summary only, and the coach writes about it from that summary.

  The bulk FIT lane no longer asks `download-fit-files` for a ride intervals.icu holds no file for: `source: "MANUAL"`, or a `file_type` that is present and null or empty. intervals.icu leaves such a ride out of the ZIP, and the missing entry failed the whole batch with `IncompleteBulkFitBatchError` on every sync, so the cursor never moved. A requested ride that is still missing from the ZIP, or that the one-file `fit-file` fallback answers 404, now keeps its summary and the cursor moves past it; a ZIP entry nobody asked for still fails the batch. Activity review's ride data no longer counts the two-sample time stream that every intervals.icu summary lands (the ride's start and end) as the ride's file, so a typed-in ride reads `typed-in` and writes its verdict from the summary, and a ride whose file never came reads `waiting`, as the A-rev-syncing board shows.

- 8df328b: User-facing: Chat's Training context now says "1 cycling activity" instead of "1 cycling activities" when you rode once in the last 7 days.

  The English `chat.trainingContext.activities_one` used the plural noun. The 12 translated catalogs that have a `_one` form already used the singular, so only their `sourceHash` moves to the new English text.

- 5553049: User-facing: The coach's verdict on Activity review now reads at normal text size instead of oversized type, so it fits in fewer lines and matches the rest of the page.

  `CoachVerdict` draws the kept verdict and the earlier verdict with the prose token (`text-base`, 16/24 px) instead of `text-lg leading-relaxed` (20/32.5 px). The race verdict uses the same component.

- 2fe68e5: User-facing: On Activity review, the coach's verdict no longer counts its replies. Its meta line now says when it was written and what from, for example "Written Wed 7 Jan, 10:22 AM, from your ride file, your Plan and your note". Write again shows only next to a reason the verdict is out of date: your note is newer than it, it was written without your note, before the ride's laps or file arrived, or before you matched the ride to another workout or to Extra. Its label now says it uses your model once, and the reason next to it is darker amber, so it is easier to read in light mode. New verdicts are at most three sentences: a judgement against the Plan (or your recent weeks when the ride has no Plan), no repeat of numbers the table already shows unless they are compared, and one thing to do in the next one to two days.

  The meta line's trigger phrases ("when you first opened this ride", "when you asked again"), the `· N coach replies · kept` suffix and the `Write again · N replies` button on every kept verdict are gone (`activity.review.verdict.{meta,metaNoPlan,metaNoPlanOn,before.*,from.*,written.*,replies_*,writeAgain_*,lapsArrived,fileArrived}` removed; `writtenOn`, `source.*`, `reason.*` and `writeAgain` added in all 17 catalogs). The out-of-date line picks one reason, the note first, then the verdict's marker. Its text uses a new renderer theme colour, `text-warn-ink` (`color-mix(in srgb, var(--warn) 75%, var(--ink))`, in `src/theme/application.css` until `@enduragent/ui` ships `--warn-ink`): 5.51:1 on the card in light (`--warn` alone is 3.78:1, under WCAG AA for 12 px text) and 8.73:1 in dark. The verdict prompt (`coachTextPrompt` in `@enduragent/engine`) asks for at most three sentences, a judgement first, no restated table numbers and a closing instruction for the next one to two days. For a ride with no Plan or outside the Plan, the verdict facts now carry `recentWeeks`: the four weeks before the ride, each with its rides, total duration and total load.

- fd03788: User-facing: The workout card on the Calendar now has an FTP history button next to the FTP line, which opens your FTP history over the Calendar without leaving it.

  `WorkoutContentDetail` puts an outline FTP history button (the Activity review FTP line's `activity.review.ftp.open` key and `registerFtpOpener` focus return) on the known-FTP line, and `CalendarView` renders the existing `FtpSheet` from the shared `ftpPanel` store under the Calendar header. The sheet closes when the workout card closes or Calendar unmounts, so it never carries over to Activity review. The pending and by-feel FTP lines keep no button, as on the G11 board.

- Updated dependencies [7113262]
- Updated dependencies [18a737a]
- Updated dependencies [9d9f7b3]
- Updated dependencies [3fde261]
- Updated dependencies [3913ace]
- Updated dependencies [be94a06]
- Updated dependencies [0b75ad8]
- Updated dependencies [1840641]
- Updated dependencies [c5772a1]
- Updated dependencies [d7eec5f]
- Updated dependencies [3ee5d21]
- Updated dependencies [1840641]
- Updated dependencies [5793f1d]
- Updated dependencies [8df328b]
- Updated dependencies [2fe68e5]
  - @enduragent/coach@0.3.1
  - @enduragent/i18n@0.5.1
  - @enduragent/coach-contract@0.4.1
  - @enduragent/core@0.3.2
  - @enduragent/coach-client@0.1.11

## 0.9.0

### Minor Changes

- 60958eb: User-facing: Chat no longer shows cards for requests that went to the old Plan page, and a request that never got there now shows its card with a note to ask in Chat. When Chat cannot check for an unfinished Plan Creation, its notice now says so and asks you to reconnect and try again.

  Chat stops using the old Plan request flow. A past transcript keeps every message, and the Plan request card no longer renders. An old handoff card whose request reached the old Plan page stays hidden, as before. Every old handoff card stays hidden until Chat has read which requests were delivered. After one good read, a failed refresh keeps the last good ids. A handoff whose request never got there shows its card, with the old Plan page line and no button. Boot no longer calls `resumePlanningRequests`, and Chat no longer calls `retryPlanningRequest`, `createPlanningRequest` or `createWorkoutPlanningRequest`. `listPlanningRequests` stays as the Plan creation card's read; Chat keeps only the ids of the messages its delivered requests came from. The FTP question refresh after a sync and the return from the Plan page reread the card through it. When that read fails, the notice now reads "We couldn’t check for an unfinished Plan Creation. Reconnect and try again.", and its Try again is off while a read runs. Activate's confirm waits for a readable `plan.list` in place of `getPlanState`. The dialog's active Plan and the Plan it replaces still come from the Plan library, as before. The engine drops the unused Plan handoff tool and its `plan-handoff` turn event. Every catalog drops `chat.notice.planningRequestFailure` and 28 keys no source uses any more, and renames `chat.notice.planningRequestLoadFailure` to `chat.notice.planCreationLoadFailure`.

- 1a721ff: User-facing: When the coach proposes a new FTP from intervals.icu's estimate, the reason now also says how your newest threshold ride in the last 14 days went, for example "Threshold 4×8 on Wed 19 Aug held 274 to 279 W with heart rate level."

  The drift basis of the `ftp` read gains `ride`: the newest ride in the 14 days up to today that is confirmed to a Plan workout, lined up by lap, has power over time and a known ride FTP, is not an FTP test (an all-out step, the `ftp-test` zone or kind, or an FTP test name), and has at least one work step whose lowest target is 88% of FTP or more. Its work steps whose length is as planned give the watts, one value when they averaged the same; "below" when any of them is below its target power; and "with heart rate level" when there are two or more and the last one's average heart rate is at most 5 bpm above the first one's. A ride whose laps are not stored yet, or whose as-planned work steps have no power, is passed over for the next one. If the newest such ride has no work step as planned, there is no sentence. The read never asks for a ride file. The confirming read leaves `ride` null. The sentence is evidence only: the proposal machine does not change.

- 96031cc: User-facing: When a Plan Change in Chat would change a workout you edited in intervals.icu and kept, the card now says "Replaces your intervals.icu edit" and what you did, and you can approve it all or approve the rest and keep your own version. A Plan Change shown before you kept an edit now updates itself and says so, instead of being discarded.

  `plan.list` marks each row of a pending coach Plan Change whose workout's intervals.icu copy is athlete-owned or deleted by the athlete (`keptEdit`: the copy's basis hash, what the athlete did, the intervals.icu `updated` stamp, and whether a Keep updated the change). A new `plan.calendar` action, `approve-change`, re-previews the change with the athlete's choice recorded as an `intervals-edits` premise: `replace-edits` applies it as shown, and `keep-edits` puts the kept rows back to the Plan's version and applies the rest. It returns `change-updated` when the shown rows no longer match. `plan_change.apply` refuses a coach change over a kept edit with `stale-version` unless that premise names the row with its current basis, and writes nothing to the copy. After the apply succeeds, `approve-change` hands each replaced copy back to the Plan, so the drain sends the coach's version or creates a deleted one again. It skips a copy that changed since the Approve read it. When the apply fails, the edit stays kept. Keeping an edit while a limit or event change is pending re-proposes that change with the request text and a `kept-edit-update` premise, and the change it replaces is left out of `plan.list`. The Chat card shows the mark on the row, one line per marked row under the list, and "Approve {n} changes", "Approve, keep my {day}" (or "{n} edits") and Cancel. Calendar operations now take the Plan Change operations object instead of a lone `applyChange`.

- 5b012df: User-facing: When your old Plan's workouts can't come off intervals.icu, the Calendar says so in a banner with how many are still there, the time and the reason, and nothing from your new Plan is sent until they are gone. This now also covers a Plan you ended, and Retry or Open intervals.icu lets you clear them.

  The banner takes the place of the old Plan library's Retry calendar. It shows after the first failed background try (`CLEANUP_BANNER_AFTER_FAILURES`), or after Not now in the Approve sheet's Removing failed state, and stays until the old Plan's cleanup is done. While the app is open, the calendar drain tries a failed cleanup again 15 minutes after each failed background try, five tries in all; a Retry or Approve is one extra try that doesn't use one of them up, and moves the next one to 15 minutes after it only when that try was already due. The same timer tries a failed send of the active Plan's weeks again 15 minutes after each failure while it is under its five-failure budget, whether a Change or a week that fell due by itself sent it, and never waits less than a second. The budget only stops the timer: a sync, an Approve or another change from the athlete still tries the send. A workout already gone from intervals.icu when the cleanup deletes it counts as removed. A Plan library read no longer kicks the drain. The open Calendar re-reads every 15 seconds while the banner shows, so a background try that fails moves its time on and one that works removes it. Retry calls `plan.calendar` `send-again`, follows the cleanup with the Approve sheet's status lines, and sends the new Plan's due weeks. The Calendar read gains `oldPlanCleanup`, with whether the old Plan was replaced or ended, also when no Plan is active. A failed cleanup records how many workouts it could not remove, whether intervals.icu refused the change or did not answer (none when the error was the app's own), and when its last background try failed, in three new `plan_reconciliation_job` columns (migration 043). English only so far.

- ab71bf1: User-facing: A ride confirmed as a race now gets its own page in Activity review: it names the race's role, shows your average power for each hour of the race, and reminds you to add your place and official time to your note. After your Plan's goal race, Next says the Plan has ended and offers to plan your next goal with the coach. The race card on Activity review and the workout sheet say "Race day", and a week's planned time no longer counts a race's placeholder length.

  A `ride-plan-detail` read of `kind: "race"` replaces the whole-ride table with an hourly power chart built from `power`: bars as % of the ride's FTP, or watts with no FTP, 20-minute bars under 2 hours, every bar in the brand colour, no chart with no power, an `aria-label` listing each part's value and an sr-only table. `PlanCalendarRideWorkout` gains an optional `race` role for event Plan Workouts, so the ride's match, its other workouts and the week's workouts carry it; the Activity review header shows it as an eyebrow ("Race · your Plan’s goal", "Race · Important", "Race · Training"), and the race-day match card reads "Plan Workout · {day} · Event" and "Race day". When the `rides` read's `nextWorkout` is null, the normal Next card gives way to the race Next: it shows on the newest ride when that ride is confirmed to the goal event, reading "The Plan ended today." on race day and "The Plan ended on {date}." later, and its "Plan the next goal" button adds "I finished {event}. Help me pick my next goal." to the Chat draft without sending. A Supporting Event's race page has the normal Next. `nextWorkout` carries the race role too, so in race week the normal Next names the race by its day and name, without its placeholder length. The Workout sheet shows "Race day" for an event, the "Other day" picker lists an event by day and name only, and a Training Week's planned total leaves out each race's placeholder length (at most 60 minutes for the goal and 45 for a Supporting Event), in the Calendar row's total, the Approve sheet's week totals and the "Week N is ready" banner alike. The Approve sheet's workout rows, the Replace blocks, the move dialog, the Change sheet, Plan details' lists and Chat's training context still show the placeholder until races go to intervals.icu as race events.

- f39b75b: User-facing: A ride confirmed as your race now reads "Race" in Activity review and on the race day's Calendar card, which names the race instead of a one-hour length, and a race ridden on another day still reads "Moved to" that day. Plan details shows your race on its own date, and the Season strip shows it in its week, or the day the Plan ends when it has no race or ends before the race.

  The coach reads each Plan's race identity from the current `plan_revision` Draft: the goal Event's date comes from the Draft's `goal`, and each `kind: "event"` Plan Workout gets a role, `goal` with no `supportingEventId`, else the Supporting Event's `Important` or `Training` role (`training` when the id is not in the Draft). `workoutOutcome` takes an `event` flag and returns `race` for a ride confirmed to an event on its day; a ride confirmed on another day stays `moved`, checked first as before. `race` counts as done. The Calendar outcome, the ride match's `outcome` and the verdict facts' `outcome` gain `race`; the ride match's `outcome` is `race` for any ride confirmed to an event, on its day or another. `PlanCalendarWorkout` gains an optional `race` role, and the Calendar plan's `targetDateKey` is now the goal Event's date from the Draft, or null for a fitness Plan. Plan details shows "Race" at that date wherever it falls; the Season strip shows "Race" only when a Training Week holds it, else "Ends" at the last week. `ride-plan-detail` returns a new `race` kind for a ride confirmed to an event: its role, the whole-ride comparison and `power`, built by the engine's pure `racePower` from the stream's time axis: average power per whole hour as % of the ride's FTP, a last part under 20 minutes joined to the bar before, 20-minute bars under 2 hours, watts with no FTP, and no bars with no power. The renderer shows a race ride's detail as before, as the whole-ride row, until the race page lands. English keys added: `activity.review.list.race`, `activity.review.match.confirmedEvent`, `activity.review.match.pairedEvent`, `plan.calendar.race.goal`, `plan.calendar.race.important`, `plan.calendar.race.training`, `plan.calendar.outcome.race`, `plan.calendar.outcome.raceLength`, `plan.calendar.season.ends` and `plan.calendar.details.endsLabel`.

- 1b7a32a: User-facing: The coach's verdict on a race now reads the race: its name, whether it was your Plan's goal or a Supporting Event, and how your power held in each hour, or each 20 minutes in a race under 2 hours. It never compares the race with targets, because your Plan stores none for a race, and its second sentence says how to recover.

  A ride confirmed to an event gets new verdict facts, `matched: { kind: "race", race, noteBeforeRide }`, in place of the Plan Workout facts. `race` is `{ name, role, durationS, power }`: the Event's name from its Plan Workout, its role (`goal`, `important` or `training`), the ride's own length, and `power: { unit, parts }` from `ride-plan-detail`'s race bars, each part labelled as the race page labels its bar ("0–1 h" to "4 h–end", or "0–20 min" to "40 min–end") with its average power in % of the ride's FTP, or in watts with no FTP, or null; `power` is null with no power. The facts carry no planned length, load or steps for a race, and the verdict's Plan week gives every event a null length, since an event's stored minutes are a calendar placeholder. The race rule tells the coach to describe pacing only from those parts, never to compare the race with a plan or a target, to use a place or an official time only from the athlete's notes, and to put the recovery advice in the second sentence. The verdict still counts as written from the Plan and from the workout note, so its meta line is unchanged.

- 5b012df: User-facing: The sidebar no longer has the old Plan and Training pages, so the Plan library, an ended Plan's details and the Training charts are gone. Your Plan lives in the Calendar, where Plan details in the top bar holds End Plan, and your rides live in Activity review.

  The renderer deletes the old Plan page, the Plan library, closed Plans' final details, the Training page with its charts and ride analysis, the Plan attention badge and the relaunch onto the Plan page. The Plan card, workout summary, Plan date hook, workout export control and Plan Change calls move to their users. The Plan library refresh that ran when the Plan page opened now runs when Chat or the Calendar opens, and the typed Plan Change editor, whose only way in was the library, is gone. Preload and main drop `getPlanState`, `executePlanTransition`, `onPlanProgress` and the Race Course picker. Every catalog drops 865 keys that only the old pages and that editor used.

- 73dff86: User-facing: Activity review now says what comes next under your newest ride: your next Plan workout, with a button that opens it on the Calendar, a reminder to check the FTP your test proposes, or, with no Plan, a button that starts a message asking the coach for one.

  The `rides` read gains `nextWorkout`: the active Plan's first workout from today on with no ride confirmed or waiting for "Is this it?", leaving out workouts removed or kept as the athlete's own in intervals.icu. It is read from the local store, with no intervals.icu call. The Next card shows only on the newest ride, never while its match is pending, and only once the FTP read has answered. It names the workout by weekday up to six days ahead and by date from seven, and its button calls the Calendar's `openWorkout`. While a planned FTP test's proposal waits, it asks the athlete to check that proposal and opens the FTP sheet. A ride with no Plan gets "No Plan yet, so nothing is scheduled." and a Chat draft that sends nothing and keeps any existing draft. With a Plan but no workout left, there is no card, except on the Plan's goal race, which gets the race page's Next.

- 65f9ad9: User-facing: Activity review now compares a ride confirmed to a Plan workout with its planned steps, step by step, with a chart of your power against the planned steps, and adds weighted average power and a link to the ride in intervals.icu to the ride's facts.

  The ride detail reads `ride-plan-detail` with `open: true` when a ride is shown and after its match changes, then polls with `open: false` every 1.5 s only while the answer is `reading`, and stops when another ride is shown, the page closes, or 20 polls in a row have failed. A sync or an FTP change reads the shown ride again with `open: false`. The table follows the lead's G12 board: rows by step, merged reps and recoveries, "As planned", "{x} short/long", "{n} W below/above" and "Not done". A ride whose laps don't line up, or can't be read yet, compares the whole ride with a line that says why; a ride with no file shows only its facts, at once and without asking for a file when intervals.icu says the ride was typed in. An unknown ride FTP shows targets in % with no chart, a ride with heart rate but no power shows only its time in heart-rate zones, and a ride with no power and no heart-rate zone times, an FTP test with no power, or a ride with average power but no power over time, compares only the whole ride's length, with a line that says why. Every chart drawn by time from the start has one title and one caption. The FTP line says "Targets use" only while watts targets are on screen. Merged reps list each rep's power up to 6 reps and wrap between the values, and from 7 reps show the lowest to highest power. A difference wraps only between its length and its power, with its dot kept on the first line, and a row label never breaks at its dash or at the space before its number. Row labels, Planned and Done hyphenate long words in the app's language, so on macOS the table fits its card at a 960 px window and wider in English, German, Finnish and Polish. The title column takes a quarter of the table, which keeps the English title on one line at the default window width, and a table too wide for its card scrolls sideways inside it. The `rides` read gains `weightedPowerW`, from the session's `icu_weighted_avg_watts`, and `intervalsActivityId`, the intervals.icu activity the comparison reads. The ride file worker now runs one parse at a time with a 16 MiB young generation, its 10 s limit lets an answer already posted win, and the macOS and Windows package checks require `ride-file-worker.js`.

  `lapsReadAtMs` is `null` for a ride typed into intervals.icu, which has no file; every other `no-laps` or `no-file` read still sets it.

- ca31247: User-facing: Activity review now shows how long a ride with no Plan spent in each power zone, as a bar with each zone's minutes, and says which FTP the zones use.

  The `rides` read gains `powerZoneSeconds`, the session's `icu_zone_times` in zone order from Z1, without intervals.icu's sweet spot bin, which overlaps Zones 3 and 4. A ride outside any Plan with some time in its power zones shows "Time in power zones" between the coach's verdict and the FTP line: Zone 1, Zone 2, Zone 3, and every zone from 4 up as "Zone 4 and above", in the brand, warn and danger colour tokens. Percentages and minutes use largest-remainder rounding, so the percentages add up to 100 and the minutes to the zones' total, rounded to the minute. When the ride's FTP is known and not an indoor one, the FTP line then reads "Zones use FTP …" in place of "FTP …".

- 8f35038: User-facing: The coach's verdict on a ride now reads its planned steps against what you did, your FTP and your note for the coach on that workout, and waits for a recorded ride's file, asking intervals.icu for it when you open the ride or press Check now. If the file still hasn't arrived 3 days after the ride, the coach writes from the ride's summary, and a verdict written before the ride's file or laps arrived says so.

  The verdict's facts gain `ride.recorded`, `matched.comparison` (the ride's FTP, the whole ride, and either the laps against their planned steps with the app's own length and power judgements, the planned steps when only the whole ride is compared and why, or the share of time in the workout's heart-rate zones) and `matched.noteBeforeRide`, the confirmed Plan Workout's note, read on every write. The ride's own note is `noteAfterRide` and still joins only on Write again. The steps and laps are left out past 300 steps. The prompt keeps the rule against invented numbers, the 2 to 4 sentence reply and the output caps, and lets the coach say what the ride means for the next workout without naming a day, a date or a workout.

  A ride with an intervals.icu record that wasn't typed in, and with no stored streams, answers `blocked: "waiting-for-file"` and Activity review shows "Waiting for this ride's file" in place of the comparison. A sync stores streams only through the reference capture, which skips gravel, mountain-bike and e-bike rides and rides outside the 12 newest of the last 21 days, and through the bulk FIT lane, which runs only on a sync the app starts. So the new `check-file` action asks intervals.icu for that one ride's streams (`/api/v1/activity/{id}/streams.json` with the capture's stream types) through `RideFilePort.streams`. The port closes a non-2xx answer without reading it and stops reading past the sync's 64 MiB JSON limit. Every 200 answer that parses is archived at the ride's start, empty ones included. One with time data is also landed as `streams:{id}`, exactly as the capture lands it, and is never written over. Activity review runs the check when it shows a waiting ride, on Check now (which also runs a sync), and again whenever a later sync has run. While the card shows, the page reads the ride again from the app every minute, with no request to intervals.icu, so the card gives way once a sync or a check lands the streams. "Last checked" is the later of the ride's last answered check and the last reference capture.

  Migration 044 adds `ride_stream_check` (when the review first waited, and when intervals.icu last answered a check). When a check answered at least 3 days after the ride started finds no time data, the ride is `summary-only`: the card goes, the comparison shows the "average power but not its power over time" line, and the verdict is written from its summary with `recorded: "file"`. A failed check, including missing credentials, isn't an answer, so the ride keeps waiting. A verdict kept from the summary while the ride's data is now `file` or `laps` has the marker `file-arrived` and the line "Written before this ride's file arrived. Write again to use it."; this also covers a typed-in ride that a device record with streams joins later, whose Write again is no longer hidden. A verdict written after the athlete opened the ride while it waited reads "once its file arrived". When the wait was given up, it reads "when you opened this ride again" if the ride first waited within its 3 days, and "when you first opened this ride" if it was first opened after them.

  The verdict stores what it read (`summary`, `file` or `laps`) and whether it read the workout note, also in migration 044. A verdict kept before 044 has no stored source. It counts as read from the file without laps when the ride has stream data, so it gets the laps line once the laps line up, and from the summary otherwise. Once the steps line up by lap and the kept verdict didn't read them, its marker is `laps-arrived` and the page says "Written before this ride's laps arrived. Write again to use them." The meta line names "your note before the ride", "your note after the ride" or "both your notes"; 4b's "your note" is now "your note after the ride". The athlete's own imported file counts before a typed-in intervals.icu record of the same ride.

  The first write waits up to 30 s while that ride's laps are being read, so the verdict usually reads them. That write is held in memory and saved, with its reply counted, only when the model is called, so a quit during the wait leaves the verdict unwritten and counts no reply. The wait's timer is cleared when the read fails. The coach-text machine and its TLA+ model gain the waiting, laps and file states and a given-up wait; `TheLapsArrive` needs a Plan Workout match; `KeptTextIsHonest` breaks for a summary verdict kept on a ride with a file before the wait was given up, and for a missing laps or file line.

### Patch Changes

- 02c24dc: User-facing: When a sync with intervals.icu fails, Activity review now says when it stopped answering, keeps your earlier rides and reviews on screen, and offers Retry. If your intervals.icu sign-in has expired, it also links to Settings so you can sign in again.

  The window's sync coordinator keeps the time of the last failed sync (an operation, partial or not-in-use failure) until a sync succeeds; an interrupted connection or a protocol fault leaves it as it was, and a quiet background sync never sets it. The sync view carries it as `failedAtMs`, and Activity review shows the panel above the ride list and the ride while it is set.

- 8bb76ce: User-facing: While Plan creation asks about fixed commitments or time off, the chat box is locked and says to finish the Plan question first, as it does for every other Plan question. A message already waiting sends once you answer.

  The commitments question was the one Plan question that left Chat open. The opening dates from #943, when chat text could count as the commitments answer; #1009 removed that path and kept the opening, so chat text there only reached the coach as ordinary chat. The controller and the Chat adapter now share one rule: an open Plan question or open answer editor blocks chat unless Plan creation is paused.

- 36913ad: User-facing: If the app loses its connection to your coach while you are typing a message, the chat box no longer keeps saying "Couldn't reach the coach" after the connection comes back. Your message is saved again by itself and stays in the box, with no restart needed.

  The chat controller remembers the text and revision of a draft save that failed and saves it again when the coach connection provider opens a new connection, unless a newer save has started or the message was sent since. If that save fails too, the error stays and the next connection tries again. A Stop request that fails also clears its in-flight guard so pressing Stop again resends it.

- 82a1331: User-facing: When you retry a stopped reply after reopening the app, your message and the stopped reply now stay in Chat above the new reply.

  Saved transcript rows are hidden only when the live Chat already shows them, so a retry that reuses a saved turn id keeps the saved athlete message. The macOS CI job now runs the five chat integration tests.

- d391582: User-facing: When the Claude Code check in Setup does not finish, Setup now says so under the AI row instead of unlocking with no message. Choose Check again to try once more.

  The check's rejection (main's 72 s deadline, or a failed IPC call) used to clear `busy` and nothing else. It now sets the new `claude-cli-check-failed` error, which the AI row shows. The new string is translated into every supported language.

- e778004: User-facing: In Settings, Coach's Retry now waits while Setup is saving or signing in, so Setup and the coach can no longer end on different providers. Coach also stays usable when only Setup's status couldn't be loaded, or while ride files are importing.

  The Coach pane locked on `onboardingCredentialMutationActive`, which also covered a failed Setup read and ride imports, while its Retry button checked only Settings mutations. Both now use one rule: Setup is loading, or a Setup operation that a refresh would drop is running (`setupOperationRunning` without the ride import).

- e9a83f0: User-facing: This update includes security fixes and behind-the-scenes updates across the desktop app and coach.

  Consolidate Dependabot npm security patches and routine dependency updates, including `i18next` v26 and transitive runtime security fixes.

- a7c8623: User-facing: If the coach stops answering while you delete a key in Settings, Enduragent now reconnects and checks the key by itself instead of sending you to the Setup screen; it asks you to reload only if the coach is back and still won't use the saved key.

  A key delete refused with `runtime-state-diverged` now leaves a retrying repair (`{ retrying, failedResends }`) instead of a repair that needs the athlete, for keys the vault can re-send (`DESKTOP_CREDENTIAL_SLOTS`). While it retries, credential changes and Remove all are blocked, Settings says "The credential was not deleted. Reconnecting to the coach…", and no Setup gate or Reload button shows. A background try first asks the coach for its runtime config and goes no further while that fails, so it does not read secure storage during an outage. Once the coach answers, the try re-reads the saved key states and the runtime config. Only when that read succeeds and the key is still `failed` does it ask main to re-send failed stored keys (`retryFailedCredentials`) and read again. Tries run right away, then after 1, 2, 4, 8 and 15 seconds (capped), and at once when the coach connection reopens. Every controller operation schedules the next try when it settles, so a retrying repair always has one pending. The repair clears when the key is no longer `failed`; after two re-sends in a row leave it `failed`, it becomes the existing "needs the athlete" state with the gate and Reload credential status. The retry keeps running after the athlete leaves Settings, a delete that diverges after Settings closed still starts it, and reopening Settings waits for a running delete. A diverged ChatGPT sign-out and storage-uncertain deletes keep today's manual reload. The credential list and reader moved to `settings/credential-entries.ts`, and the retry scheduler lives in `settings/credential-repair.ts`.

- d38521f: The coach drops the code that only the old Plan and Training pages and the old Chat planning flows used. That covers the legacy planning operations and lifecycle, the cycling draft builder, the planning request intake, the race outcome code and most of the race course code, the Training page's activity analysis, and the kernel repositories nothing reads any more. The RPC methods `getPlanState`, `executePlanTransition`, `createPlanningRequest`, `createWorkoutPlanningRequest`, `getPlanningRequest`, `retryPlanningRequest`, `resumePlanningRequests`, `getActivityAnalysis` and `plan.history` are gone, with the `coach.planProgress` notification and the PL-T and PL-S ids. `listPlanningRequests` stays as Chat's Plan creation read. Every table and migration stays.
- 6348e52: The 16, 20 and 24 px frames of the Windows `app-icon.ico` and `tray.ico` now come from `app-icon-windows-16.png`, `-20.png` and `-24.png`, which the logo generator draws on the pixel grid. Shrinking the 512 px source with `sips` had turned the two lower riders into grey smudges at those sizes. The 32 px and larger frames are still resampled from `app-icon-windows.png`.

  User-facing: Windows taskbar and tray icons are now drawn crisply at small sizes.

- 1dab807: User-facing: If you chose a language that differs from your computer's, the app no longer briefly switches to your computer's language when you open Settings or when the coach reconnects.

  The language preference now has one meaning for `loading`: nothing has been read yet. Re-reading a known preference keeps the confirmed value on screen until the answer arrives, and the view state type no longer allows `loading` to carry a value.

- 6e4c3d4: The spend meter labels an OpenRouter `anthropic/` route as explicitly cached, because the engine now sends cache markers on it.

  User-facing: With an Anthropic model through OpenRouter, most replies now cost less, and Settings › Spending says "Explicit caching on this route." for that model.

- 7bdc757: Settings › Spending labels OpenRouter `google/` routes as provider-dependent caching instead of "caching unavailable". Gemini 2.5 and newer cache prompts implicitly on OpenRouter.

  User-facing: Settings › Spending no longer says caching is unavailable for Gemini models through OpenRouter, because Gemini 2.5 and newer cache prompts by themselves.

- 29ec661: User-facing: When the app stays open while the model list is updated, saving a key, picking Claude Code or signing in with ChatGPT in Setup now works instead of failing with "Coach choices are unavailable right now". After a save, Setup shows the updated model list. If the updated list no longer offers the model you chose, Setup saves nothing and shows that message over the updated list, so you can choose again.

  Main forgot every model list revision except the two newest it had served, so a Setup draft from an older revision was refused. Main now remembers the models it served for each revision while the window is open, and applies the newest list to every Setup write: key save, selection apply, ChatGPT sign-in and activation, and OpenRouter sign-in. When the newest list no longer offers the draft's provider or the listed model the draft names, main refuses the write. Key saves, selection applies and ChatGPT sign-ins get a stale-draft answer, and OpenRouter sign-in is refused as invalid input. A model the athlete typed is applied as before. Setup sends each write once. It reads the list again after every successful save, after a stale-draft answer and after an OpenRouter sign-in refusal. When the athlete's chosen model is gone, Setup keeps their provider and selects its default model.

- Updated dependencies [02c24dc]
- Updated dependencies [d391582]
- Updated dependencies [60958eb]
- Updated dependencies [1ac51e9]
- Updated dependencies [e9a83f0]
- Updated dependencies [a7c8623]
- Updated dependencies [d38521f]
- Updated dependencies [1a721ff]
- Updated dependencies [96031cc]
- Updated dependencies [5b012df]
- Updated dependencies [6e4c3d4]
- Updated dependencies [7bdc757]
- Updated dependencies [ab71bf1]
- Updated dependencies [f39b75b]
- Updated dependencies [1b7a32a]
- Updated dependencies [5b012df]
- Updated dependencies [73dff86]
- Updated dependencies [65f9ad9]
- Updated dependencies [ca31247]
- Updated dependencies [8f35038]
  - @enduragent/i18n@0.5.0
  - @enduragent/coach-contract@0.4.0
  - @enduragent/coach@0.3.0
  - @enduragent/coach-client@0.1.10
  - @enduragent/core@0.3.1

## 0.8.0

### Minor Changes

- 71a5e7d: User-facing: When you first open a ride in Activity review, the coach writes a short verdict on it with one reply on your own model; if that fails, the ride says so and spends nothing more until you press Write again. You can leave the coach a note on the ride that it reads when you write again, and Ask the coach, here and on a Calendar workout, now adds its question after whatever you have already typed in Chat.

  The `plan.calendar` RPC gains `read-review`, `write-verdict` (with an `expected` state and reply count, refusing with `review-changed` when they moved on) and `save-note`; `decide-ride` also starts the verdict when the athlete answers the match, and a verdict that cannot start never fails the saved match. The verdict moves only through the engine's `coachTextStep`, which now records whether a failure came from the model or from an interrupted write and writes again on open only after an interrupted one. It runs in the background on the athlete's chat model under the new `coach-text` caller, asks for low reasoning effort with a 600-token cap only where the provider honours it (OpenAI reasoning models, codex-agent; Anthropic keeps thinking off at 600) and otherwise keeps the provider's default effort with a 2,000-token cap, aborts before its lease runs out, never abandons a write whose job is still running, and is stored with the note, the failure's cause and the last kept verdict in the new `activity_review` table (migration 037). The engine exports the writer from `@enduragent/engine/coach-text-writer`. `createWorkoutCardController` drops `composerEmpty` and prefills through `requestComposerPrefill`, like Activity review's Ask.

- df8343a: User-facing: A new Activity review page, below Calendar, lists your rides by Training Week and shows each ride's facts. When the app asks "Is this the Plan Workout?", answer yes, no, or another day's workout, and the Calendar shows your answer.

  The `plan.calendar` RPC gains `rides`, which runs the match refresher over the active Plan's part of the range and lists cycling rides with a ride-centric Plan Workout match and the Plan's Training Weeks, and `decide-ride`, which confirms a suggestion, turns it down as Extra, or matches the ride to another nearby workout, and refuses with `match-changed` when the match differs from the `expected` one the page showed. The Plan Workout match repository now lets the athlete take back a confirmed heuristic match and confirm a pairing turned down earlier, and never stores a second confirmed match, or a new suggestion, for a workout or ride that already has a confirmed one; `observe` returns null when it stores nothing and leaves an unchanged suggestion as it was. Confirming a match deletes the other suggestions for that workout and that ride, and the new `withdraw` deletes a suggestion or an intervals.icu pairing the system derived, never the athlete's own answers, so both come back when the evidence returns. The match refresher stores no length for a zero-length ride, withdraws an intervals.icu pairing the ride no longer carries, and the Plan page projection prefers a confirmed match over a suggestion. Turning down or moving a ride's match records its current intervals.icu pairing as unpaired, so the pairing does not come back. Matching a ride again to a workout whose intervals.icu pairing the athlete turned down clears that unpaired row (`clearUnpaired`) and stores the athlete's own match.

- 09a5e23: User-facing: A new Plan now waits for your Approve before anything reaches intervals.icu. The Calendar shows this Training Week and next as one set to approve, and Settings can make each later week wait for its own Approve. You can also turn on starting Enduragent at login so later weeks go out on time.

  Activation writes "waiting for Approve" in the same transaction. While the first Approve waits, later weeks show the day they will go out. The renderer gains a Start at login bridge over two trusted IPC channels, reusing the tray's durable login-item path.

- 0bcd503: User-facing: When you edit, move or delete a Plan workout in intervals.icu, the Calendar now marks it and asks what you want. Keep makes the Plan follow your change; Put back restores the Plan's version on intervals.icu. Nothing is changed until you choose.

  The `plan.calendar` RPC gains change-detail, keep-change and put-back. Each reads the event back from intervals.icu before it acts, and a newer edit is shown first instead of being overwritten. Keep on an edit or move applies a Plan Change that keeps the physical workout id.

- 95d3c9a: User-facing: You can drag a workout to another day on the Calendar. The app asks first, offers to swap with a workout already on that day, and moves it on intervals.icu too. The card then reads "Moved by you".

  The `plan.calendar` RPC gains `move-workout`. It applies one Plan Change with a `move-by-you` intent, which keeps physical workout ids, and marks the intervals.icu copies as moving so the next run updates the same events. Calendar workouts gain `movable` and `movedByYou`.

- d984b4f: User-facing: A new Calendar page shows your Plan one Training Week per row, with each workout's result: done as planned, done differently, missed, or waiting for you to confirm a ride. Each week shows whether it is on intervals.icu yet, and rows start on your region's first day of the week. Without a Plan, it lists your Activities by date.

  The `plan.calendar` call gains a `read` action that returns a date range of the active Plan's workouts, outcomes, copy states and Training Week status, plus the athlete's Activities. The desktop passes the region's first day of the week to the renderer from `app.getLocaleCountryCode()`.

- 2efcf2b: User-facing: The Calendar has a Plan details panel with your Plan's dates, progress and history, and with Replace Plan and End Plan. Ending a Plan keeps today's workout and any workout you changed in intervals.icu, unless you choose to remove those too.

  The `plan.calendar` RPC gains `plan-details` (history from applied Plan Changes, plus what End would remove, keep for today, and leave as the athlete's own) and `save-end-choice`, which stores the athlete's ticks for the cleanup run before the existing `plan.close`.

- 7cba733: User-facing: Replacing your Plan no longer changes intervals.icu until you approve, so Not now leaves your old Plan there. The Approve sheet lists the old Plan's workouts that come off from tomorrow on, and the new Plan's first two Training Weeks go on only after those are gone.

  Replace activation records a cleanup hold (migration 036, `plan_cleanup_hold`) instead of a cleanup job. The new Plan's first `approve-weeks` releases it in the same transaction through the engine's `athlete-approves-replacement` step, and can carry the athlete's ticked changes as the old Plan's close choice. Ending or completing the waiting Plan releases its holds, and the drain releases any hold whose replacement no longer waits. The `plan.calendar` read gains `replacing`.

- 3436f66: User-facing: Your Plan now keeps this Training Week and next on intervals.icu, sending each new week 7 days before it starts. Changes you make to a Plan workout in intervals.icu are kept instead of being put back by the app.

  The desktop calendar mirror sends whole Training Weeks and keeps intervals.icu's own read-back of each workout as its baseline. It writes only after re-reading the event and finding it unchanged, and never sends a write that changes nothing. End and Replace remove the old Plan's own workouts from tomorrow on, and leave today's workout and the ones the athlete changed. A new `plan.calendar` call approves weeks and saves the "Approve each week" setting.

- 75e77dd: User-facing: Click a workout on the Calendar to open its card, where you can see whether it is on intervals.icu, move it to another day, ask the coach to change it, or export that day's workouts. A new Plan now starts on the first day of your week by default, or today when your event comes sooner, and you can still pick another day.

  Workout cards in the grid are buttons that open the card over the grid; a workout changed in intervals.icu still opens its change sheet. Only one Calendar sheet is open at a time. Move… opens the existing move dialog, which gains Earlier day and Later day buttons that step over days the workout cannot move to and keep focus at the ends. Ask the coach saves a draft naming the workout and day into an empty composer and opens Change in Chat; nothing is sent. Export reuses the workout archive export for that day.

  The start-timing question offers `first-day-of-week` (answered as `earliest` with the next first day of the computer's region week, computed in the renderer) and `earliest` ("Pick another day"), and gains an optional `latestAllowed`, the event date, which the coach enforces. A picked day is now the Plan's start; the draft builder moves it only by whole weeks, past weeks with no day to train or a picked day that has already passed, and the answer summary states that start. Stored `as-soon-as-possible` answers and stored questions keep their old meaning. The cycling creation builder version is now 2.

- 5d9edbc: User-facing: Open Calendar in Chat now opens the Calendar on this week, and the coach's Plan, week and workout cards appear for your Plan, with buttons that open Plan details, the Calendar or that workout. A workout card shows its steps in watts once your FTP is known.

  The header's "Open Active Plan" and the Training context panel's "Open Plan" become "Open Calendar". Plan reference cards no longer need a phase or a safety guardrail, so they render for Chat Plans: the Plan card drops its Phase row, the week card its phase line, and the week and workout cards use the Calendar's dates ("Mon 5 Jan"). The workout card shows the Calendar card's step rows, its purpose from the workout's why, and its Safety guardrail row only when one exists. The card contract keeps its "Open Plan" action; the renderer labels the button by focus ("Open Plan details", "Open Calendar", "Open workout") and routes it to Plan details, this week or a new `openWorkout(planWorkoutId, dateKey)` Calendar action. Each closes any workout sheet left open from an earlier visit and keeps a running change, move or End Plan. `openWorkout` waits for the Calendar's read, shows the workout's week and opens its sheet, or only shows the week when the sheet can't open. The planning read adds each workout's content and the FTP in watts for the card; `read_plan_reference` leaves both out, so the coach sees what it saw before. The desktop coach no longer has the `request_plan_handoff` tool, so Chat makes no new handoff cards. An old handoff card, of any kind, keeps its title under "Plan request" and says the request went to the old Plan page, with no button. The workout attachment loses "Review in Plan". The kept Chat notices name the Calendar, and the coach's Plan gates read "This Plan is managed in the Enduragent desktop app. Change it in Chat there." because the desktop's Telegram channel shares them.

- dbe61e3: User-facing: When the coach can't answer because your Claude Code, Codex or ChatGPT sign-in has ended, your AI provider account is out of credits, or your provider no longer offers the model you picked, Chat now says so under your message and tells you what to do next. Before, it showed only a red icon and Retry, or blamed an API key you don't have.

  Core classifies a provider error whose code or type is `model_not_found`, or Anthropic's `not_found_error` on the anthropic route, as the new `model_unavailable` failure (a bare 404, which a wrong base URL also returns, stays generic), and an OpenAI 429 whose error type or code is a billing limit (`insufficient_quota`, `credit_balance_exhausted`, spend or usage limits) as `payment_required`, so it is no longer retried as a rate limit. The route comes from the chat model's provider; a 429 from any other provider stays a rate limit. The engine chooses the athlete copy from the failure and the provider: a sign-in failure on Claude Code, Codex or ChatGPT gets the new `subscription-signed-out` kind with the existing "sign in again" message, a 402 from a key provider other than OpenRouter gets the new `provider-credits` kind, and a missing model gets the new `model-unavailable` kind. Chat shows these three, and OpenRouter's credits notice, as a red notice under the kept message. A rejected API key, rate limits and other failures keep the icon and Retry. Telegram and the terminal keep their existing replies. The three new error kinds change the turn-event wire, so the coach protocol moves from 38 to 39.

- 8fb56b4: User-facing: After a Plan ends, Activity review keeps its rides, and the rides you confirmed, under headings that name the Plan and the day it ended, and you can still answer them for 14 days. On an event day the day's longest ride is offered as the event, and the Calendar asks "Is this it?" without opening Activity review first.

  Each `PlanCalendarRide` now carries its own `plan` (`planId`, `name`, `status` of `active`, `closed` or `closed-read-only`, `lastDateKey` and `trainingWeek`), and the `rides` result drops its single `plan` and `PlanCalendarRideWeekSchema`. The coach resolves a ride's Plan in this order: the Plan that confirmed it, else the active Plan when its span holds the day, else the newest closed Plan that holds it, else the active Plan as before. A completed Plan's span ends on its last day; a stopped Plan's ends on the day it was stopped, and it offers no workout after that day unless a ride already confirmed it. The `rides`, `ride-plan-detail` and verdict reads and `decide-ride` all use that Plan, suggestions refresh only on the days each Plan owns, and a closed Plan turns read-only 15 days after its last day: no suggestion, no other-day list, and `decide-ride` refuses with `no-active-plan`. The Calendar `read` now first refreshes the active Plan's suggestions, still store-only, over the part of its range inside Activity review's window (119 days ago through today), in its own transaction; a failed refresh is rolled back and logged as `plan_calendar_suggestions_not_refreshed`, and the read goes on. The kernel's match guard spans Plans: no Plan suggests or confirms a ride another Plan confirmed, and a confirmation clears every Plan's other suggestions for that ride. Each refresh starts by deleting the Plan's suggestions for rides a different Plan confirmed (`dropHeldSuggestions`), and withdraws any Plan's intervals.icu pairing that intervals.icu moved or dropped for the rides it covers (`readPairings`). Migration 042 indexes `plan_workout_match(activity_id)` for those reads and the guard. `refreshPlanWorkoutMatches` suggests a `kind: "event"` Plan Workout for the longest same-day cycling ride whatever its length, before any other workout that day, withdrawing any other open suggestion for that ride; any other pick skips a ride that already carries another workout's suggestion, so a ride carries at most one. Activity review adds the English `activity.review.list.earlierPlanWeek` key, and groups rides by Plan week in first-seen order, so a ride the old Plan holds on the new Plan's first day joins its Plan's group.

- 001b496: User-facing: You can leave a short note for the coach on any workout in your Calendar, and the coach reads it in Chat and when it changes your Plan. The note stays on this computer and never goes to intervals.icu.

  Migration 039 adds `plan_workout_note` (one note of up to 500 characters per Plan Workout, deleted with its workout). `plan.calendar` gains `save-workout-note` and each Calendar workout gains `note` and `noteEditable`; saving starts no sync, no coach reply and no model call. End Plan and a released Replace delete the notes on the workouts they take off. The planning read gives the current week's workouts an `athleteNote` and lists later notes in `upcomingNotes` (20 nearest, with `upcomingNotesLeftOut`), and the Plan Change check receives the notes from today as `athleteNotes`.

- b1c59e1: User-facing: The coach now sees each Plan workout's steps and purpose when you ask about your Plan, and knows whether those steps have an FTP behind them.

  The planning read maps a workout's stored `content` to an English `purpose` (the Calendar card's "why" sentence) and to `targets`, its steps on one line in % of FTP only, for example `warm-up 10m 45-65%; 3x (6m 88-94%, 3m 50%); cool-down 8m 45%`. Steps that would pass the 2,000-character limit are left out rather than failing the read. Workouts without content keep the old mapping, and `guidance` is never mapped. The Plan gains `ftpKnown`, read from the store's own athlete, and the `read_plan_reference` description says what `targets` and `ftpKnown` mean.

- 2a0d62e: User-facing: An FTP you choose while building a Plan in Chat is set in intervals.icu when you approve your first two weeks, and no workout is sent before it is. If intervals.icu does not answer, nothing is sent and you can retry, send with targets by feel, or wait.

  FtpFacts now come from the store: the connection, the one FTP, whether a Ride settings record landed, and the latest wellness eFTP, rounded once. The first Approve rereads intervals.icu, writes the chosen FTP with the full Ride record when none is there, uses intervals.icu's FTP when one appeared (the same number included, with no write and no ftp_accepted row), uses the store's synced FTP when the reread fails, and returns ftp-not-set otherwise, leaving the delivery waiting. Before the write, plan_start_ftp records that this Plan is setting the FTP, and nothing is written if that record fails. A later reread that finds the chosen number counts it as set by this Plan, also at Retry or after a crash, and never for another Plan. The ftp_accepted row and the Plan's written outcome are recorded in one transaction right after the write, so both stay when the Approve is then refused or the Plan ends. Migration 040 widens ftp_accepted with plan-estimate and plan-typed bases and adds plan_start_ftp for the first Approve's attempt and outcome. A settings sync runs before the first weeks are sent only when intervals.icu's FTP is not in the store yet; after a write they go out at once. The Approve sheet gains a Your FTP block that stays through a Replace's removal, setting-ftp and ftp-failed states, and "Send with targets by feel" unless intervals.icu already has an FTP; the Calendar gains a first-Plan banner after Not now and the chosen FTP on workout cards until Approve.

- 60bd772: User-facing: When intervals.icu has no FTP, Chat now asks one last question before it builds your Plan: use intervals.icu's estimate, type your FTP, plan a 20-minute FTP test first, or build by feel for now.

  Plan creation gains an `ftp` answer key, an `ftp-question`, and steps up to 10 of 10. Whether the question is asked comes from one live input, FtpFacts: it is asked when intervals.icu is not connected or has no Ride FTP, and never after "No training for now". When intervals.icu has an FTP, the question offers that FTP and the test, and an earlier eFTP, typed or by-feel answer counts as intervals.icu's FTP without making the Draft stale. Workout content gains a `max` target, allowed only in the FTP test's main step, the `ftp-test` zone and kind, and the `set-ftp` reason. With a "test first" answer the Draft builder, now version 4, puts a 60-minute FTP test in the first slot that allows hard training, has 60 minutes under every limit, and comes before the last 7 days ahead of an Event. A Plan Change never shortens the test and counts it as hard training: when a Change takes 60 minutes of hard training from its day, the test moves to the first later day that fits, under the creation answers and every Change still applied, or is removed when none does. The test takes the place of the nearest hard session in its week, which becomes an Endurance ride, or is dropped when the week would otherwise go over its weekly hours. In a fixed Plan where no workout can trade days with the test, it replaces the target day's workout. A Change can now remove a ride the athlete didn't name, when the FTP test takes its place. When only the last 7 days before an Event could hold the test, the question's note and the Plan Change line say so. When no week has room within its weekly hours, or the only days left are in weeks that have already had their hard session, the Plan Change line says that. A no-hard restriction that ends the day before the Event counts as covering the whole Plan. A workout with an all-out step sends no steps to intervals.icu. The FTP itself is written by the first Approve (see ftp-at-approve).

- 1949824: User-facing: Enduragent now uses one FTP, the one in intervals.icu, shows each ride's FTP and FTP history on Activity review, and writes a coach's proposed FTP to intervals.icu only after you confirm. Chat's Change one thing no longer offers Correct FTP, past FTP changes stay in Plan history, and Plan details no longer shows old FTP guidance.
- 9f32ae9: User-facing: In Settings › Spending you can now choose what happens when today's spend reaches your daily cap. Warn keeps the coach answering as before; Stop makes the coach skip new messages until tomorrow or until you raise the cap, and a message you send in the app meanwhile waits and goes out then.

  The daily cap file moves to version 2 with a `mode` of `warn` or `enforce`; a version 1 file reads as `warn` with its amount unchanged, and a version 2 file round-trips instead of falling back to the $0.50 default. The coach engine adapter checks the cap before each of its six turn-running methods and, when the cap is enforced and reached, returns a `spend-cap-reached` refusal without calling the model. An unknown status never refuses. Protocol version 40 adds `capMode` to the spend summary, an optional `mode` to `setDailySpendCap`, and an optional `refusal` to chat, queue and decision results.

- f15d20d: User-facing: You can now send a trace of each coach turn to a tracing tool you run yourself, such as Jaeger, to see how long the model and each tool took and what each turn cost. It is off unless you turn it on with two settings described in the privacy guide, and it never sends your messages, the coach's replies or your training data.

  When the coach process starts with `ENDURAGENT_OTEL=1` and `OTEL_EXPORTER_OTLP_ENDPOINT` set, `withLocalCoach` starts an OpenTelemetry trace provider (service `enduragent-coach`) with a batch processor and an OTLP/HTTP exporter to `<endpoint>/v1/traces`, and flushes it after the coach shuts down. The SDK and exporter load by dynamic import only then; with either variable missing nothing loads and nothing is sent. An unusable endpoint prints a warning and keeps tracing off. Exports give up after 2 seconds, so a collector that is down loses that batch with a warning and never fails or holds up a turn or an exit. The README and the privacy guide name the exporter as an outbound request.

- 9ef4f21: User-facing: Every training workout in a new Chat Plan now has real steps, a zone, an estimated load and a line on why it is there, and its Calendar card shows them, with watts from your FTP in intervals.icu or as % of FTP until one is set.

  The creation builder moves to version 3 and stores typed `content` (steps as % of FTP, zone, load, why) on each non-event Draft workout. Plan Changes recompute it. Keeping an intervals.icu edit that changes a workout's length removes it, because the athlete's version is the truth. Undo restores it as it was, and Plans built before it keep no content until a change touches a workout. The `plan.calendar` read gains each workout's `content` and the current outdoor `ftp`, and the Draft card model gains `ftpWatts`. intervals.icu receives exactly what it did before; nothing new is sent.

- b476f6d: User-facing: intervals.icu now shows each Plan workout's steps and load when it has your FTP, so your head unit gets watts for every step. Without an FTP in intervals.icu, workouts go there as before, with no steps.

  The Chat calendar mirror writes each workout's description at send time from its stored `content`, as step lines in % of FTP, and only while the one FTP is known. A "Warmup" line heads a warm-up step and a "Cooldown" line a cool-down step; both are intervals.icu syntax and stay in English in every locale, like "3x". The text is part of the send fingerprint, so an FTP appearing or being removed rewrites the workouts in the two-week window once. Athlete edits are still never overwritten, and a past workout keeps what intervals.icu has. A workout matched to a ride keeps its text there when only the text would change. A coach change to its day, name, sport or length still goes out, with the current text. When the steps are removed, intervals.icu keeps the load and intensity it computed from them. Rows without `content` keep any stored description unchanged.

### Patch Changes

- 3adc44c: User-facing: Asking the coach to change a workout from the Calendar now opens a clean Plan-change draft and brings your earlier Chat draft back once the change is sent or cancelled.
- cf69384: User-facing: When intervals.icu stops accepting your sign-in, your Plan no longer says "Updating calendar" while nothing is being sent; it asks you to connect instead. After you sign in again, your planned workouts go to your intervals.icu calendar right away, without waiting for you to open Plan or for the next sync.

  The Plan calendar status and the plan-creation calendar line now treat a rejected intervals.icu sign-in as not connected, using the same check as the plan calendar drain. The 24-hour stale-sync pause on Plan Changes and the Supporting Event candidates still count any saved sign-in, so a rejected one neither lifts the pause nor hides synced races. Every store window, including the refresh after a new sign-in, now kicks the calendar drain when it finishes.

- df97440: User-facing: When you type your own answer to a Plan or coaching question, the chat box stays at the bottom and says to finish your answer first, and Stop responding stays there while the coach is still replying.
- b4c2cc2: User-facing: Queued chat messages now keep sending after failed replies or removed commands, oversized plan edits no longer leave stray bubbles, and startup or file-drop hiccups recover cleanly.

  Unifies chat queue drain scheduling across failure, removal, and reset paths, clears draft errors after successful sends, serializes coach decision mutations away from active streams, retries failed startup probes individually, validates plan-change text before updating the transcript, guards async plan epochs and disposal, and adds timeout cleanup and busy-state Dismiss handling for dropped attachments.

- 5a13099: Add Discard next to Retry message when a Chat reply is stopped or fails. Discard drops the held message through the new `discardQueuedTurn` queue call, so later queued messages send and New chat stays available while a message waits for retry.

  User-facing: After you stop a reply or a reply fails, you can now discard that message instead of retrying it. Messages you sent afterwards then go to your coach, and New chat stays available.

- 78c0c28: User-facing: Starting a fresh session automatically no longer drops queued follow-up messages or prints two fresh-session notices.

  Preserves the durable chat queue across automatic stale-session resets, replays live queue events for overlapping `resumeChatQueue` callers, and removes the duplicate archive disclosure instruction from the model prompt.

- da117ef: User-facing: Chat decision shortcuts now respond only while Chat is open, drafts stay intact across view switches and slash commands, and messages no longer duplicate or blank when views refresh.

  Resets `queueRevision` on New Conversation, filters live turns out of reloaded history pages, flushes Composer drafts on unmount and slash acceptance, scopes Chat decision shortcuts to the Chat view, and preserves buffered streaming text when views remount.

- b928891: User-facing: While a ChatGPT sign-in is open in the browser, the coach can now restart without stopping, and Telegram setup no longer waits for the sign-in to finish.

  The ChatGPT login used to hold the main process's credential mutation lock for the whole browser wait, up to 5 minutes. A coach restart's key replay queued behind it, ran out the 5 s readiness limit, and left the coach unavailable until relaunch. The login now takes the lock only to store the sign-in, with the abort check inside the lock.

- 3255d8f: User-facing: When an earlier Claude Code check finishes long after you checked again, Setup now keeps your newer result, so Continue does not fail after Setup showed Claude Code ready.

  A Claude Code check that missed its 72 s deadline and settled later cleared the newest "ready" result, so activation probed again and could time out. The late check still clears the account probe cache, but the ready result is now recorded and cleared only by the newest check that settled.

- f8d2fe0: User-facing: Choosing Claude Code in Setup no longer trusts a Claude Code sign-in check from long ago: when the last check is more than a minute old, it checks again before switching your coach to Claude Code.

  Activation reused the last "ready" result of the Claude Code check with no age limit. It now reuses it only within `CLAUDE_CLI_READY_REUSE_MS` (60 s). After that it joins a check already running, or forces a fresh one that clears the 5-minute account probe cache.

  A check that is not forced can still use the account probe that Claude Code's own cache kept for up to 5 minutes, and activation reuses a check that finished within the last minute. Both are pinned in `claude-cli-status.test.ts` to avoid a second probe right after the athlete's selection.

- 6b2d249: User-facing: Stop now ends a reply at once even if you changed the coach in Settings while it was streaming. Changing the coach or deleting the AI key in use during a reply now fails right away with a "try again" message, instead of hanging or sending you to the Setup screen.

  A runtime change (`configureRuntime`) that arrives while a chat turn runs now returns the refusal `busy-replying` before it puts the barrier up, so Stop, the runtime config read and the transcript reads are not queued behind a drain that waits for the whole reply. A catalog pin moves into the replacement's prepare step, so a refused change does not pin the new catalog. The startup refresh still waits for running turns. On a key delete, the desktop maps `busy-replying` to a `runtime-unavailable` refusal and leaves the key and its runtime state as they were.

  The coach protocol version goes to 38, because the new `busy-replying` refusal reason is a wire change.

- 4383fe4: User-facing: Disconnecting Intervals.icu while a sync is running now stops the sync and disconnects right away. Before, Disconnect could wait 30 seconds, fail with "could not be reconciled", lock Settings and leave the sign-in in place.

  The coach's configureRuntime aborts the sync window that holds the store lane, and any window that starts while the clear waits, when it receives an intervals.icu clear_credential. The clear then applies inside the 25 s deadline and the vault revokes and removes the token. A sign-in replacement still waits for the sync.

- a88cdea: User-facing: When ChatGPT stops accepting your sign-in, Setup now says the sign-in expired and offers Sign in with ChatGPT, which opens the browser so you can sign in again. Before, Setup kept showing ChatGPT as Connected and gave you no way to sign in again.

  When the coach's refresh of the ChatGPT token is rejected twice, it marks the stored profile in `auth-profiles.json` as rejected, compared against the profile it refreshed so a newer sign-in is never marked. A successful refresh or a new browser sign-in clears the mark. Main's ChatGPT status reports a marked profile as `{ state: "configured", runtimeReady: false, reason: "sign-in-expired" }`. The renderer keeps it as an expired credential that cannot be activated, so Sign in starts a fresh browser sign-in, and Settings refreshes the sign-in status when it opens. The coach's OAuth token reader moves out of `composition.ts` into `oauth-access-token.ts`.

- 1ab9418: User-facing: Enduragent now reopens automatically if installing a desktop update fails instead of closing without restarting. Update downloads, automatic background checks, and Try again now recover cleanly after errors, and the sidebar no longer flashes "Restarting…" while checking for updates.

  Replaces implicit update and quit flags across `update-controller.ts`, `update-state-machine.ts`, `quit-coordinator.ts`, `main/index.ts`, and the renderer update controller/UI with explicit closed phase unions. Detaches failed and ready operations immediately (eliminating retry wedges), resets the download transfer watermark on differential-to-full fallback, arms macOS Squirrel readiness listeners only after archive download completes, commits the updater only after configuration succeeds, keeps the 6-hour check timer scheduled on transient startup floor or config failure, freezes update IPC and controller synchronously before async shutdown awaits, relaunches the current app once on failed update drain/install handoff (including synchronous and asynchronous updater or native readiness errors), blocks renderer clicks before initial hydration, separates pending `checking` from `restarting` in `UpdateAvailableButton`, and surfaces IPC check rejections after intermediate pushes. Promotes all 10 findings in `.agents/skills/verify-update-download/` to guarded TLC controls.

- eefa039: User-facing: Today's spend in Settings now includes AI requests that failed, timed out or were stopped, with the usage your provider reported before they ended. A request that ended before reporting any usage adds $0.00, so today's total can be a little lower than your provider's bill.

  Every model-call row in the usage ledger now carries the turn that made it (`turnId`), whether the call succeeded (`outcome: "ok" | "error"`) and, for a failed call, why (`errorClass`: a failure reason or `aborted`). A failed, timed-out or aborted call now writes its row with the known usage of the steps that finished before it ended. The spend meter counts a failed call with no usage figure as a known zero, so one failed call does not mark the day incomplete. Known usage is a lower bound: an HTTP error carries no usage figure, and the provider may still bill the step that was in flight.

- aac85bb: User-facing: If you quit the app while your first sync is still downloading your intervals.icu history, the app now finishes that download by itself the next time you open it. Your recent rides still show up right away, and the older ones fill in after. Before, your older rides stayed missing until you pressed Sync now.

  The coach's startup refresh publishes the usual 84-day snapshot first, as before. Then the coach reads the saved history-download state: not started, in progress at a saved cursor, or complete. Only a download in progress resumes, in a store window of its own that captures again when the download finishes. The store lane stays free during each intervals.icu request. A complete download is left alone. A download that never started is left to the first sync that runs when Setup finishes. Nothing resumes while intervals.icu rejects the sign-in. A failed resume is logged as `history_download_resume_failed` and changes neither the startup refresh nor the six-hour schedule. The next launch or Sync now picks the download up again from its cursor. Quitting the app stops the resumed download.

- 7d6ed8b: User-facing: When your Intervals.icu sign-in is saved but the coach can't use it, Setup now says so and points you at the button on screen (Retry saved keys, or Sign in again), instead of asking you to reload a status that wasn't there.

  Main now reports a sign-in that was saved but could not be applied as `saved-not-active` instead of `uncertain` / `runtime-uncertain`, since the vault has already marked it `failed`. The renderer shows the new `setup.error.intervalsSavedNotActive` message (translated for every catalog) for a saved sign-in whose runtime state is `failed`, and keyboard focus lands on Retry saved keys after such a sign-in when that link is shown. While the row shows the "stopped accepting the sign-in" state, where Retry saved keys is hidden, the message keeps pointing at Sign in again instead. `setup.error.intervalsRuntimeUncertain` is removed.

- 858cff5: User-facing: If the coach is slow to answer right after you delete a key in Settings, you now stay in Settings with a Retry for the setup status, instead of being sent to the full Setup screen while your coach still works.

  The delete path's catch marked the deleted credential as needing repair when Setup's follow-up read timed out, and a repair credential makes Setup required. A failed read is not a reason to repair: the catch now keeps the repair state it had.

- 3c671c6: User-facing: If your Mac's Keychain was locked when the app started, unlocking it now lets Setup save your keys right away. Before, every save said macOS encryption was unavailable until you pressed Retry in Settings or restarted the app.

  Before each credential write, the app now asks the Keychain again whenever it is not using it. The flag that allowed that re-check only while a key cleanup was pending is gone: the backend selection is the only state.

- c5b2b5e: User-facing: If the language you pick on first launch can't be saved, the language screen now stays open with a message and a Retry button, instead of jumping to Setup in English.

  The shell keeps the language screen up after a failed first-launch save, and the screen shows the failure in the chosen language. Settings keeps its existing "Language preference unavailable" message.

- a4187b3: User-facing: Setup and Settings now offer each AI provider's current models, with up-to-date prices, and new setups start on a current model. If a provider has retired the model you picked, the app now uses its replacement.

  Bundled model catalog seed revision 12, matching the published catalog revision 12. Revision 12 is revision 10 plus the old DeepSeek name `deepseek-v4-flash`, labelled "DeepSeek V4.1 Flash (old name)": released builds still default to it, and DeepSeek serves it with V4.1 Flash at the same price. New defaults: Anthropic `claude-sonnet-5-5`, OpenAI `gpt-6.2-sol`, Google `gemini-4-hydrogen`, DeepSeek `deepseek-flash` (replaces the retired `deepseek-v4-flash` name), Qwen `qwen4-max`, Kimi `kimi-k3.1-pro`, Z.ai `glm-5.3`, OpenRouter `deepseek/deepseek-v4.1-flash-1017`. Summariser defaults: Anthropic `claude-haiku-5-5`, OpenRouter `deepseek/deepseek-v4.1-flash-1017`. Retired or withdrawn ids are removed: MiniMax M2.7 and M2.7 Highspeed, Kimi K2.6 and K2.7 Code, Gemini 3.7 Flash, and `qwen/qwen3.8-max` on OpenRouter. Sign-in lanes (ChatGPT, Codex agent, Claude subscription) are unchanged. Saved configs that name a model its provider retired load with the replacement: `gemini-3.7-flash` to `gemini-3.8-flash`, `deepseek-v4-flash` to `deepseek-flash`, `MiniMax-M2.7` to `MiniMax-M3`, `MiniMax-M2.7-highspeed` to `MiniMax-M3.1-Flash`, and `qwen/qwen3.8-max` to `qwen/qwen4-max` on OpenRouter.

- bba219f: User-facing: When starting a new conversation fails partway, Chat now finds out whether it started and says so, and New chat works again without restarting the app. If Chat still can't tell, a Check again button lets you look again.

  After a failed reset, Chat reads the session, the newest transcript page and the queue once, and compares them with what was showing before. Turns and coach questions that are gone mean the reset landed, so Chat finishes it, keeping anything typed or sent after the failure; ones that are still there mean it never started, so Chat returns to normal. When the page can't tell, Chat stays uncertain. The reset itself is never sent twice.

- a6e5783: User-facing: If you open Enduragent without a network connection, it now reconnects to Intervals.icu by itself once the network is back. Until then, Sync tells you Intervals.icu isn't connected instead of saying your training data is synced.

  When main re-applies the saved intervals.icu sign-in and the coach refuses it as `ownership-unavailable`, main retries the saved keys after 15 s, 1, 2, 5, 10 and 15 min, waits without spending an attempt while the Mac is offline, restarts the schedule when the Mac wakes, and stops on shutdown. In the window, a sync that the coach skips for a missing key while a sign-in is saved fails as `not-in-use` with its own message. While Sync is in that state the window re-reads the coach's runtime configuration every 30 s and on focus, and syncs once when the coach has the key. The touched sync files no longer swallow errors silently.

- 4f34f17: User-facing: If you use OpenRouter, you can now list backup models in your config file. When your main model fails, OpenRouter answers with the next model on the list, and your spending shows the model that actually answered.

  `llm.fallback_models` in `config.yaml` is an ordered list of OpenRouter model ids. It is read only while `llm.provider` is `openrouter` and is sent as the OpenRouter `models` request field, with `model` still first. When a model on the list answered any step of a call, the usage ledger's generation row records that model (the last one) and keeps OpenRouter's reported cost without the catalog estimate for the configured model. Otherwise the row keeps the configured model, even if OpenRouter names it with a different id. The model call span keeps `gen_ai.request.model` and adds `gen_ai.response.model` when a listed model answered. The runtime config's strict field check accepts `fallbackModels` and rejects it on other providers or when it is not a list of non-empty ids.

- 0c559cf: User-facing: If a new Intervals.icu sign-in is refused while your current one still works, Intervals.icu now stays connected. Before, the sidebar and Setup asked you to sign in again although sync kept working with your current sign-in.

  The coach's rejected-sign-in check in getRuntimeConfig now tests the applied intervals.icu credential when one is applied, and falls back to the offered credential only when none is. Before, it also tested the offered credential, which configureRuntime stores before the apply and keeps after a refusal. A replacement that intervals.icu answered with 401 during the account check, and that the coach then refused as ownership-unavailable, made the healthy credential in use read as rejected. A refused first sign-in, with nothing applied, still reads as rejected until it is replaced or removed.

- aebd0d5: User-facing: When Enduragent finds that Intervals.icu no longer accepts your sign-in, for example during its background sync, the sidebar now asks you to sign in again within a minute. Before, it waited until you came back to the window or synced.

  The coach learns of a rejected sign-in from its own syncs and chat tool calls, and the window reads that only through `getRuntimeConfig`. The window now re-reads it every 60 s while no sync is running, every 30 s while Sync reports the saved sign-in is not in use, and not at all during a sync, which ends with a read of its own. Focus and the read after each sync stay as they were.

- 5de1cb7: User-facing: When the old Plan's workouts cannot be removed from your intervals.icu calendar, the new Plan's workouts now wait even if you replace the Plan again, and the active Plan shows "Calendar sync failed. Retry available." (or "Connect to mirror Workouts" while intervals.icu is not connected) instead of "Up to date".
  User-facing: Retry calendar now stays available after repeated failures and removes the old Plan's workouts at once.

  The calendar drain and the Plan library read one barrier from `readCleanupBarrier`: the active Plan's mirror waits while any cleanup of another Plan is not verified, not only the newest one, and the active card shows that cleanup. A failed cleanup always offers Retry. Retry sends `retryCalendar` on the next `plan.list`, which reopens failed cleanups. Automatic cleanup retries keep the 15-minute wait after five failures, and mirror jobs keep their five-failure budget.

- 48c0d42: User-facing: After a storage warning at startup, "Remove all credentials" now leaves Setup ready to save new keys. Before, every save kept failing until you restarted the app.

  A successful credential reset now returns the vault's storage state to pending: it clears the store-wide "uncertain" latch, the per-slot uncertain marks, the pending reconciliation and the verified parent folder, inside the vault's own lock while the reset still holds the credential mutation lock. The latch itself still lasts until restart when nothing resets the storage.

- 9912a8c: User-facing: When the model your coach uses leaves Enduragent's model list, Settings → Coach and Setup → API key → Advanced now name it as no longer listed instead of showing it as a model you typed, say that your coach keeps using it, and offer a one-press switch to its replacement when there is one. Nothing changes until you press Switch or pick another model.

  Main now answers the LLM configuration with the saved model classified as `listed`, `retired` (with `replacedBy`, or null when the model list offers no replacement) or `custom`, carried on `active` as `kind`. The classification reads the new `DROPPED_MODELS` table in `@enduragent/core`, which names the replacement for each model the list dropped but saved configurations keep, and offers a replacement only when the list the window received lists it. The preload checks the new keys exactly. Setup and Coach show the retired model as its own option, keep it selected, and re-send it unchanged when saved; the Switch button saves the replacement through the existing Coach and Setup save paths.

- 4d6757a: User-facing: Pressing Review setup in Settings, Coach now only takes you to Setup. The Coach section keeps showing your coach and its controls instead of "Not configured" and "Loading coach settings…".

  The Coach settings controller no longer closes its pane before handing off to the inline Setup panel. Settings stays mounted, so nothing reopened the pane; it now stays in its current state and still reloads once Setup connects a provider.

- 61490e9: User-facing: Fixed a race in Settings that could briefly make saved credentials show as unavailable when Telegram status refreshed at the same time.
- a98a899: User-facing: After you switch provider in Settings, Coach, the Setup panel shows the provider your coach really uses, and deleting a key you no longer use keeps you in Settings instead of sending you to the Setup screen. While Setup is saving or signing in, the Coach controls wait for it.

  Setup kept its own copy of the active coach from its first load and dropped the configuration on every later refresh. Now every successful load adopts the configuration, and Setup's draft is kept only when the athlete edited it. A Coach save refreshes Setup, and the Coach pane is disabled while a Setup credential operation runs, so that refresh cannot drop a running Setup operation.

- 03053ce: User-facing: Setup now runs one sign-in at a time. While your coach activates or another sign-in waits for your browser, the Intervals.icu buttons, "Import ride files instead" and Start coaching stay locked, so a second click no longer shows a false "check your connection" error or hides Cancel sign-in.

  Every Setup action and row control now reads one shared check for a running Setup operation: a busy step, a ChatGPT sign-in or activation, an OpenRouter browser sign-in, an Intervals.icu sign-in, or a ride import. The OpenRouter panel's own Reopen and Enter a code links stay usable during its sign-in.

- 4be4457: User-facing: When the coach comes back after a slow start, Setup now loads its status again by itself instead of waiting on "Setup status couldn't be loaded" until you choose Retry.

  When the cold-start reads ran out, Setup's unavailable state latched, and the lifecycle `ready` event refreshed only the language. It now also refreshes Setup while Setup's last read failed.

- 1ebd764: User-facing: If the app can't use your saved Intervals.icu sign-in, the Intervals.icu row in Setup now shows a warning and "Signed in, but not working yet" instead of a green "Connected".

  The Setup training row now checks that the saved Intervals.icu sign-in is active in the coach, the same way training-data readiness does. A sign-in that is saved but `failed` or `stored-inactive` gets a new `not-working` row state with an attention disc, a new `setup.training.subtitle.notWorking` subtitle (translated for every catalog) and the Disconnect action; the existing retry and error panel are unchanged.

- c33bbf7: User-facing: Screen readers now read the Setup screen in your app language instead of as English.

  `SetupGate` hard-coded `lang="en"` on its `main` element. It now uses the active phrasebook's language tag, as the checking screen in `Shell` already does.

- a32be64: Keep the startup checking screen up until the first language check finishes when the computer language is unsupported, so Setup does not flash before the language picker.

  User-facing: Fixed a brief flash of the Setup screen before the language picker on first launch.

- d928eff: User-facing: Desktop app updates now download much less data, and Telegram workout chart labels render reliably in the desktop app.

  Exclude non-runtime TypeScript declarations, TypeScript sources under `node_modules`, workspace `src/` directories, build-time i18n catalogs/glossaries, and unused browser bundles from `app.asar`, and unpack `clawpdf`'s `pdfium.esm.wasm` and `@enduragent/core`'s `workout-chart-font.otf` into `app.asar.unpacked` so differential updates reuse immutable large binaries and `@resvg/resvg-js` can read the chart font from disk.

- 564916f: User-facing: The sidebar's Sign in again link for Intervals.icu now waits while Setup or a Settings change is busy, instead of opening Settings without starting the sign-in.

  The link switched to Settings and called `connectTrainingData`, which does nothing while a Setup credential operation runs. It is now disabled by `setupSignInBlocked`, which joins the two checks `connectTrainingData` refuses on: a running Setup credential operation and `credentialChangesBlocked`.

- a8e100c: User-facing: If the app's window crashes or closes during a ChatGPT or Intervals.icu sign-in, opening the window again now lets you sign in right away, instead of saying "check your connection" or that a sign-in is already in progress.

  A browser sign-in now belongs to the window that started it. Disposing a window's onboarding IPC cancels the ChatGPT login that window started, and an Intervals.icu sign-in that is not approved yet ends when the asking page's webContents is destroyed.

- 666cc1c: Chat shows the spend cap once under Stop. When the Stop banner is up, a refused queued message or a refused decision answer no longer adds a second copy of the cap message under it; the refusal still shows when the banner is not up yet, and on the Plan surface, which has no banner. This refines the unreleased Stop mode, so it adds no release note of its own.
- c9a1cc7: User-facing: If intervals.icu refuses your API key or sign-in while a sync downloads ride recordings, the sync now says it couldn't finish instead of saying your training data synced.

  A 401 on a recording download no longer counts as an unfetched recording. `attempt` in the capture's lane report rethrows a refused sign-in, so the reference capture fails, the store window fails, and Sync shows its retryable failure. The older reference fetch now fails its stream loop on a 401 the same way. A 403 or a 404 on a recording download still counts as an unfetched recording. An OAuth 403 already starts the sign-in check, which marks the sign-in rejected when the check confirms the refusal. The change also runs `oxfmt` over `lane-report.ts` and the live-bundle test, which the format gate requires once a file changes.

- 3cb16f8: User-facing: Changing your coach model in Settings no longer leaves chat summaries or memory saves stuck on a costlier model. Summaries stay on your provider's cheaper default when one exists, and follow your chosen model again after trying GPT-6 Astra.

  Tracks explicit summary (`compactModel`) and memory-save (`flushModel`) overrides separately from derived defaults (`provider-default`, `follow-chat`, `astra-fallback`) in `resolveRuntimeConfig`, persists explicit overrides, the provider's summary default as before, and `before_astra_model` while on GPT-6 Astra; it no longer persists a summary or memory model that only followed the chat model or the pre-Astra model, which is what made them stick. `config.yaml` names the explicit ones in `explicit_background_models`, written only when there is one. `loadConfigFromYaml` reads a file without that list, as older versions wrote it, by value: a `compact_model` equal to the provider's summary default or to the chat model is derived again (the provider's summary default where there is one, else the chat model), because older versions moved a `compact_model` equal to the chat model along with every model pick; a `flush_model` equal to the chat model follows the chat model; on GPT-6 Astra both are the model used before Astra; any other saved value stays explicit. `LLM_COMPACT_MODEL` and `LLM_FLUSH_MODEL` stay explicit.

- 7cb2cf2: User-facing: After your Mac wakes from sleep, your training data now starts refreshing within a minute if a scheduled sync was missed while it slept. Before, with the app window closed, it could stay out of date for up to six more hours.

  The six-hour store refresh now waits in steps of at most one minute and runs once the wall clock reaches the six-hour mark. Before, it waited on one timer for the whole gap. macOS does not count sleep time toward that timer, so a Mac that slept past the mark synced up to six hours late unless something else woke the coach. A wall clock set back a little no longer runs the refresh just before the mark and then again at it.

- f523d71: User-facing: If the coach turns a sync away before it starts, for example while it is getting ready for an update, the sidebar now offers Try again instead of a disabled "Sync unavailable" that asked you to quit and reopen Enduragent.

  The sync coordinator accepts an error reply that arrives before any progress notification as an operation failure the athlete can retry. It publishes that failure without refreshing the training context, since the coach ran nothing. A success with no progress is still a protocol fault, and an error after completed progress still is too. The desktop e2e fixture can take the coach's invocation coordinator, so a spec can close and reopen admission.

- e5cd8df: User-facing: When Enduragent can't read your Telegram settings, the Telegram row in Setup now says so and offers Retry, instead of offering Create as if no bot were set up.

  The Setup Telegram row now follows the Telegram settings state `{ status: "error", kind: "load" }`: the row shows the attention mark and the Settings pane's existing copy ("Telegram settings aren’t available. Keep the app open and try again."), and Retry (the existing `settings.telegram.retry` label) calls the Telegram settings port's `retry()`, which re-reads the status. Create is not offered, and an open bot setup panel cannot use a token or confirm a deletion, until a status read succeeds. No new copy.

- 0e2786b: User-facing: When intervals.icu asks the app to slow down during a sync, the app now waits a moment and tries the training-data check once more, so your training data still updates. Before, Sync now could end on "Sync needs attention", and a scheduled sync could leave your training data out of date until the next one.

  A 429 on the reference refresh's athlete, activities, wellness or events request now ends that run as `fetch_failed` with the Retry-After it returned, as ADR-0011 asks. The sync window then waits that long, at least one second and only when it is 30 seconds or less, and runs the reference refresh once more inside the same window and request budget. A second 429, or a longer Retry-After, ends the window as before, and the next scheduled sync tries again. A 429 on the athlete, wellness or events request no longer blocks coaching as if the data were invalid.

- 1799249: User-facing: Settings now shows live download progress, transfer size, speed, and a preparing step while Enduragent downloads an app update.

  Surfaces throttled download progress (percentage, transferred and total megabytes, and transfer speed) and a dedicated macOS preparing phase from the desktop updater through preload and IPC into the Settings Application card, with localized strings across all 17 supported languages.

- 47463fa: User-facing: Desktop app updates download only what changed since your previous version, now from a server close to you, so future updates finish faster.

  Both macOS and Windows release plans now emit `useMultipleRangeRequest: false` in `app-update.yml` so `electron-updater` asks for one byte range per request, which `updates.enduragent.icu` serves from its edge cache, instead of multi-range requests that older feed builds rejected with HTTP 502 and the current feed must fetch from GitHub range by range. `update-controller.ts` now wires a safe structured updater logger (`createSafeUpdaterLogger`) that records differential download plans, summaries, and fallback causes without leaking URLs, tokens, headers, or user paths, and a differential blockmap verification helper exercises `electron-updater`'s `computeOperations` and single-range download path.

- c12d9f1: User-facing: If the connection drops while a sync is running, Enduragent now checks the sync again by itself once it reconnects, so the sidebar and your training data catch up without pressing Try again. The sidebar now says "Connection interrupted. Enduragent will check the sync again when it reconnects."

  The window's connection provider gains `onConnectionOpen`, which fires after a new connection replaces one that was lost or retired, never for the first one. The sync coordinator asks the coach again at once when it is left on an interrupted sync with nothing running. When those re-asks keep getting interrupted, each next one waits longer (5 s, 30 s, 2 min, then every 5 min) until the athlete or first sync starts one again. The training context reads the athlete state again when its last refresh failed and no read of its own is running. Both stop listening when disposed. Old code-quality findings in the touched files are cleared without changing behavior.

- Updated dependencies [71a5e7d]
- Updated dependencies [df8343a]
- Updated dependencies [09a5e23]
- Updated dependencies [3adc44c]
- Updated dependencies [0bcd503]
- Updated dependencies [95d3c9a]
- Updated dependencies [d984b4f]
- Updated dependencies [2efcf2b]
- Updated dependencies [7cba733]
- Updated dependencies [cf69384]
- Updated dependencies [3436f66]
- Updated dependencies [75e77dd]
- Updated dependencies [78c0c28]
- Updated dependencies [5d9edbc]
- Updated dependencies [dbe61e3]
- Updated dependencies [8fb56b4]
- Updated dependencies [6b2d249]
- Updated dependencies [001b496]
- Updated dependencies [b1c59e1]
- Updated dependencies [4383fe4]
- Updated dependencies [a88cdea]
- Updated dependencies [eefa039]
- Updated dependencies [aac85bb]
- Updated dependencies [2a0d62e]
- Updated dependencies [60bd772]
- Updated dependencies [7d6ed8b]
- Updated dependencies [c5b2b5e]
- Updated dependencies [a4187b3]
- Updated dependencies [bba219f]
- Updated dependencies [a6e5783]
- Updated dependencies [1949824]
- Updated dependencies [4f34f17]
- Updated dependencies [0c559cf]
- Updated dependencies [5de1cb7]
- Updated dependencies [9912a8c]
- Updated dependencies [a94f8f2]
- Updated dependencies [38b4cbd]
- Updated dependencies [1ebd764]
- Updated dependencies [d928eff]
- Updated dependencies [9f32ae9]
- Updated dependencies [c9a1cc7]
- Updated dependencies [3cb16f8]
- Updated dependencies [7cb2cf2]
- Updated dependencies [f15d20d]
- Updated dependencies [0e2786b]
- Updated dependencies [02c7694]
- Updated dependencies [1799249]
- Updated dependencies [c12d9f1]
- Updated dependencies [9ef4f21]
- Updated dependencies [b476f6d]
  - @enduragent/coach@0.2.0
  - @enduragent/coach-contract@0.3.0
  - @enduragent/i18n@0.4.0
  - @enduragent/coach-client@0.1.9
  - @enduragent/core@0.3.0

## 0.7.0

### Minor Changes

- b0c88aa: User-facing: You can now connect OpenRouter by signing in through your browser instead of pasting a key. Pasting an OpenRouter key still works, and Setup tells you when your OpenRouter account still needs credits.

  Setup and Settings gain an OpenRouter lane next to ChatGPT subscription. Sign-in uses OpenRouter's PKCE flow with a loopback callback on 127.0.0.1, or a code copied by hand when the browser cannot hand back. The key goes into the existing `openrouter` vault slot through the same write as a pasted key, and only an operation id, a phase, a closed refusal or the credit status reaches the renderer. The credit status comes from `is_free_tier` on `GET /api/v1/key` and is never stored. Intervals.icu now shares the loopback sign-in module in core.

- 0eb83f7: User-facing: When your OpenRouter account runs out of credits, Chat now says so and offers an Add credits button that opens OpenRouter's credits page. Your message stays in Chat, so you can send it again once you have added credits.

  Core classifies an HTTP 402, or OpenRouter's mid-stream `{ code: 402 }` error part, as the new `payment_required` failure ahead of the message-text heuristics. The engine turns it into the new `openrouter-credits` error kind only when the chat model runs on OpenRouter; a 402 from any other provider, and Telegram and the terminal, keep the generic message. The turn is not retried. Chat shows the message under the kept athlete message with Retry, and Add credits calls the existing main-process `openOpenRouterPage("credits")` bridge, so the renderer never builds a URL. The kind lives only on the in-memory turn, so after a relaunch the failed message shows the usual Retry without the credits text.

### Patch Changes

- c404a91: User-facing: You can now chat with your coach while your first training-data sync is still running. Before, typing a message or opening Settings during a long first sync could leave the app on "Connection interrupted" until you quit and reopened it.

  A sync no longer holds the store lane while an intervals.icu request is in flight. The backfill, the capture and the curve refresh fetch through the store runtime, which frees the lane until the whole response has arrived and takes it back before the next store step; the wait for the legacy refresh frees it too. Preference reads, setup status, chat drafts and chat turns now run between the sync's store steps. File imports and intervals.icu sign-in changes still wait for the whole sync. A coach call that times out now fails alone instead of closing the shared connection and failing every other call on it; a caller's abort and a protocol fault still close it.

- 2cbc4a5: User-facing: The Model list in Setup and Settings now shows every model's full name, and the check mark next to the selected model no longer covers its name.

  The open model list now grows to fit its longest name instead of matching its button's width, stays inside the window, and the button keeps its width.

- 0992b39: User-facing: Plan workouts that the app puts on your intervals.icu calendar no longer pile up as extra copies each time the app checks the calendar. Workouts with steps now show those steps and their training load in intervals.icu. Copies made by earlier versions stay on your calendar.

  intervals.icu replaces a client's `uid` with its own, so the calendar mirror could never find the events it had made: it created them again on every run and never verified. The mirror now marks its events with `external_id`, which intervals.icu keeps, and no longer sends `upsertOnUid`. It sends only the description, because intervals.icu keeps a client `workout_doc` as is and then cannot read it.

  The reconciler and the outside-edit check no longer compare `workout_doc`, nor the duration of a described workout, since intervals.icu derives both from the description. Adopting an outside edit no longer copies intervals.icu's `workout_doc` into the Plan. Plan calendar events stay outside the chat workout tools, now that their `external_id` is visible. Events made by earlier versions are not recognised or removed.

- aef6b47: User-facing: Moving to another ride while its analysis is still loading no longer interrupts a sync that is running or cuts off the coach's reply.

  The ride analysis passed an abort signal to `getActivityAnalysis`, and the coach client closes the window's whole shared connection on any caller's abort, so every other call on it failed. The analysis no longer passes a signal; a superseded load is dropped by its generation when its answer arrives. The client's abort behavior is unchanged.

- b0c88aa: User-facing: Settings now shows your new coach route and the Delete button for a newly connected AI provider right away, without leaving Settings and coming back.

  Every successful provider connection in Setup, pasted key, browser sign-in or reactivation, now refreshes the open Settings coach and credential panes in place, even when the Setup status refresh fails. The Coach pane keeps its current values until the new route arrives, keeps an unsaved model draft, and reloads after Review setup closed it.

- 78ecb9c: User-facing: When your rides come from imported ride files or are already saved on your computer, the Intervals.icu row in Setup now shows a green check and says your rides are saved, matching the "2 of 2 required ready" badge. Connect stays there if you want to sync new rides from Intervals.icu.

  The Setup training row now reads the same training-data readiness that the badge and Start coaching use. Without an Intervals.icu connection but with imported or kept rides, it shows a ready disc, a new `setup.training.subtitle.savedRides` subtitle (translated for every catalog), and keeps the Connect action.

- Updated dependencies [c404a91]
- Updated dependencies [b0c88aa]
- Updated dependencies [0eb83f7]
- Updated dependencies [0992b39]
- Updated dependencies [78ecb9c]
  - @enduragent/coach@0.1.9
  - @enduragent/coach-client@0.1.8
  - @enduragent/core@0.2.0
  - @enduragent/i18n@0.3.0
  - @enduragent/coach-contract@0.2.0

## 0.6.1

### Patch Changes

- 50a36f2: User-facing: After you sign in to intervals.icu again, today's plan now reaches your intervals.icu calendar the next time your plan refreshes. Before, the calendar could keep showing "Calendar sync failed." after you signed in again.

  While intervals.icu rejects the signed-in token, two calls that nobody asked for now wait for a working sign-in. Re-applying the same sign-in to a running coach no longer starts a store refresh, and the plan-calendar push leaves today's job untouched instead of using up its five attempts. Sync now still sends its requests, the first request after a coach start still detects the rejection, and a plain API key works as before.

- 2b129f8: User-facing: When Intervals.icu stops accepting your sign-in, you can now disconnect it in the app as well as sign in again.

  The Intervals.icu row in the "sign-in stopped working" state now offers Disconnect beside Sign in again. Disconnect uses the same confirmation, revoke attempt and local removal as the connected row, and afterwards the row, the Settings warning and the sidebar notice return to not connected.

- 2fd6f2e: User-facing: Setup and Settings no longer ask for your injury status, so you can start coaching as soon as your AI and training data are connected.

  The `injury-status` Setup row, its intake draft and persistence in the onboarding controller, the `saveIntake` RPC, the `intake` field of `getSetupStatus`, the kernel intake repository, and the `setup.intake.*` and intake error catalog keys are removed. Setup now has two required items. `PROTOCOL_VERSION` moves from 36 to 37. The `intake_flags` table and any row an earlier version saved stay in the store untouched; nothing reads or writes them anymore, and no migration runs.

- 16539a7: User-facing: If you start a new chat while writing your own answer to a coach question, the message box now comes back instead of staying hidden until you restart the app.

  The coach decision panel now reports its custom editor as closed when it unmounts, the same way the Plan editors do, so the chat view stops hiding the composer for an editor that no longer exists.

- 72e5255: While intervals.icu rejects the signed-in token, the six-hour store refresh skips its turn and logs `scheduled_store_refresh_skipped`. An owner check that is retried with a token already marked as rejected is refused without a request. That guards a daemon started with a signed-in token in its config or environment; the desktop app does not start its daemon that way. A new sign-in resumes the refresh, and Sync now still sends its requests. A plain API key syncs as before.
- 759c8d9: User-facing: The Windows app in the Microsoft Store now installs on Windows 10 as well as Windows 11.

  The Store package's minimum Windows version drops from `10.0.22000.0` to `10.0.19041.0`. CI now registers the Store package on a Windows Server 2022 runner (build 20348, below Windows 11) and runs the packaged self-test against its executable.

- Updated dependencies [50a36f2]
- Updated dependencies [2fd6f2e]
- Updated dependencies [72e5255]
  - @enduragent/coach@0.1.8
  - @enduragent/coach-contract@0.1.7
  - @enduragent/coach-client@0.1.7
  - @enduragent/i18n@0.2.5
  - @enduragent/core@0.1.11

## 0.6.0

### Minor Changes

- 2f95252: User-facing: Connect intervals.icu by signing in with your browser instead of copying an API key.

  The intervals.icu row in onboarding and Settings now offers "Sign in with Intervals.icu". It opens the intervals.icu consent page, shows "Waiting for browser…" with "Cancel sign-in" and "Open the sign-in page again", then "Completing sign-in…" while the main process verifies the account against the training history on this Mac and stores the token in the encrypted vault, and finally "Connected as <name>". The clipboard paste channel is removed. API keys saved before this change keep working. Closing the setup surface cancels a sign-in that is still waiting for the browser.

### Patch Changes

- 4cdb8f3: User-facing: The Mac app has a new icon, three riders in an echelon, in the Dock and the menu bar.

  Replaces the teal "e" app icon with the E0 mark on Asphalt. `app-icon.png` and `app-icon.svg` now follow the macOS icon grid (an 824 px rounded square with a shadow on a 1024 px canvas), and the menu-bar templates are drawn on whole pixels at 16 and 32 px. Windows icons now come from the full-bleed `app-icon-windows.png`, so the 16 px tray frame is not shrunk by the macOS padding. The README header shows the horizontal lockup, with a light and a dark version.

- 8798eb3: Bump Electron from 44.4.3 to 44.9.1 to fix a pointer-lock permission request that could be attributed to the wrong frame. Bump Vite from 7.3.6 to 7.3.7 in `apps/desktop` and `apps/desktop-renderer` to pick up the patched `launch-editor`, which fixes three Windows advisories in the dev server's open-in-editor route. Vite runs only during development and builds, so the Vite bump does not change the shipped app.
- 29e7393: User-facing: Disconnecting Intervals.icu now also removes Enduragent's access on Intervals.icu, and the app asks you to sign in again if Intervals.icu stops accepting your sign-in.

  Disconnect in Settings now revokes the signed-in token on intervals.icu (`disconnect-app`) through a scoped vault read, then deletes it locally even when the revoke fails, and the result line says which happened. A plain API key is only removed locally. Core tracks bearer credentials that intervals.icu rejects: a 401 marks the credential, a 403 is confirmed with one probe of the athlete endpoint, and any successful response clears it. The runtime config snapshot reports this as `intervals.credential_rejected`, and the renderer shows "Sign in again" on the Intervals.icu row and in the sidebar footer.

- 0f98543: Correct the two `@resvg/resvg-js` 2.6.2 Windows integrity hashes in `pnpm-lock.yaml` so pnpm installs `@resvg/resvg-js-win32-x64-msvc` on Windows, and let the Windows package verifier accept that one native module, which electron-builder unpacks to `app.asar.unpacked`. The verifier accepts it only at `node_modules/@resvg/resvg-js-win32-x64-msvc/resvgjs.win32-x64-msvc.node`, in the ASAR index and on disk, only as an x64 PE binary, and only when a runtime package declares `@resvg/resvg-js`. Every other native module is still rejected. Without the binary, the Telegram workout review could not render its chart on Windows.
- 9cc7ea2: Add `package:win-store`, which builds an unsigned x64 AppX for Microsoft Store submission from the Partner Center identity in `ENDURAGENT_STORE_IDENTITY_NAME`, `ENDURAGENT_STORE_PUBLISHER`, and `ENDURAGENT_STORE_PUBLISHER_DISPLAY_NAME`, with tile images generated from the Windows app icon. When the app runs from a Store package (`process.windowsStore`), it never becomes update-eligible, keeps the package's own AppUserModelID, and leaves the start-at-login item out of the tray menu. The Windows CI job builds the package with a synthetic identity and checks its manifest. Nothing ships to the Store from this change.
- Updated dependencies [edd9d10]
- Updated dependencies [29e7393]
- Updated dependencies [2f95252]
- Updated dependencies [4346aa2]
  - @enduragent/core@0.1.10
  - @enduragent/i18n@0.2.4
  - @enduragent/coach@0.1.7
  - @enduragent/coach-contract@0.1.6
  - @enduragent/coach-client@0.1.6

## 0.5.9

### Patch Changes

- 5ca1eb3: The macOS release verifier now adds the last lines of `codesign`, `stapler` or `spctl` output to its failure message, so a failed signing or staple check says why it failed.

## 0.5.8

### Patch Changes

- 1cb7f32: User-facing: Norwegian, Swedish, and Chinese training messages now use plain words for fitness, fatigue, and form.
- d4be2cf: User-facing: A wellness day that leaves out weight, resting heart rate, heart-rate variability, or sleep is no longer skipped.

  `WellnessDaySchema` required `weight`, `restingHR`, `hrv`, `sleepSecs` and `sleepQuality` to be present, so a day that omitted one failed to parse and was dropped. The five keys now default to `null`. First of six changes for #1130.

- 0852155: User-facing: If a sync cannot keep any of the wellness days it fetched, the coach now says the sync failed instead of saying you have no data.
  User-facing: If a sync keeps only some of the wellness days it fetched, the coach now says how many of the days you asked about are missing.

  `laneHealth` reads a lane's report as `ok`, `partial` or `lost`, and `judgedDrops` lists the drops it judges: every drop except rows the provider withheld, with recordings whose download failed left out. `laneStanding` pairs that health with the civil dates of the judged drops. `runReferenceCapture` returns the report beside the manifest. The store runtime logs `capture_lane_lost` or `capture_lane_partial` with the lane, its counts and up to five judged drop lines, still publishes the capture, and hands the wellness lane's standing to the store reader. The reader answers a lost lane with `wellness_unreadable`, and a partial lane with a `notice` that counts only the dropped days inside the requested range. A dropped row without a civil date is logged and adds no notice. The capture command prints one line per lane that dropped a row, with `dropped=` for judged drops, `withheld=` for rows the provider withheld, `first_drop=` taken from the judged drops and `first_unfetched=` for a failed request. It exits 3 when a lane is lost, and reads the failure category through the store writer's wrapper. A capture named by `--replaces` is loaded and replayed before the first request and the first store write, and a capture that cannot be is refused with nothing written. The store runtime logs that refusal as `capture_replacement_refused` with the capture id. Sixth of six changes for #1130.

- 1e3c8f9: User-facing: Wellness days sync again, so the coach can see your resting heart rate, heart-rate variability, and sleep.
  User-facing: A fatigue score you log yourself is kept apart from your training-load fatigue in synced days.

  Every path that turns a platform wellness day into a `WellnessDay` now goes through `decodeWellnessRow`: capture, the paged pull, the stored projection, the legacy sync, capture replay, and the two fixture tools. The raw fetch tool `tools/fetch-real-athlete.ts` still writes days as the platform sends them. `landWellnessRow` in the sync package turns one wire day into its archive identity and its typed store row. The store column `fatigue` holds only the self-reported score, and the field archive keeps the load averages under `load`. `renameTpFieldsOnWellnessRow`, `parseRenamedWellnessRow` and the injected wellness decoder are removed. A day with a value that cannot be stored is rejected whole. The paged pull names the key of a value it cannot store, and the fixture tool names the key of a day it cannot decode. Capture still skips that day without a count until the next change adds the per-lane report. Third of six changes for #1130.

- aae19b5: User-facing: The coach now tells a fatigue score you log apart from your training-load fatigue when it looks up wellness straight from intervals.icu.
  User-facing: The coach's wellness lookup now includes fitness and weekly fitness change for synced days.
  User-facing: The coach now says when some wellness days could not be read.

  `decodeWellnessRow` moves the score intervals.icu sends under `fatigue` to `subjectiveFatigue`, renames the load averages, and parses the day. It rejects a row that already carries a coach-only key, a row that still holds a platform load key after the renames, a score that is not a whole number, and a load average that is not a number. The live reader decodes each row, so `intervals_fetch_wellness` and the athlete snapshot read coach words in live mode. A row that cannot be decoded is skipped with a `notice` that names the first unreadable wellness field of each skipped day. A day skipped for a platform load key or for not being an object is counted but not named; when none can be decoded the read fails with `wellness_unreadable`. Stored days are unchanged, but the tool's key list now passes `fitness` and `weeklyFitnessChange` for them. Capture, projection and the legacy sync still use the rename and parse pair. Second of six changes for #1130.

- Updated dependencies [1cb7f32]
- Updated dependencies [1b37d2b]
- Updated dependencies [129a0d1]
- Updated dependencies [0852155]
- Updated dependencies [1e3c8f9]
- Updated dependencies [aae19b5]
  - @enduragent/i18n@0.2.3
  - @enduragent/coach@0.1.6
  - @enduragent/core@0.1.9

## 0.5.7

### Patch Changes

- f6b439c: User-facing: On a Mac, Restart appears only after an update is ready to install. If preparation fails, the app stays open so you can try again. Install this version once by hand if the app you have now cannot update itself.

## 0.5.6

### Patch Changes

- 313e2b9: User-facing: Settings Setup shows the AI that powers your coach in the first row, and no longer lists that same Active credential again underneath.

## 0.5.5

### Patch Changes

- 6e57252: User-facing: Setup and Settings keep the usual model list when a saved catalog update would have left providers empty.

  A higher-revision installation snapshot with only a Synthetic provider previously beat the bundled catalog, so a selected provider such as OpenAI Codex became custom-only with no models. Live candidate evaluation and local snapshot selection now skip catalogs that drop bundled suggested providers.

- fcf49e8: User-facing: After you reopen Chat with a stopped coach reply, the notice again explains that the response stopped and still offers Retry beside that copy.

  `queue-snapshot` restores `progress` with `CHAT_RESPONSE_STOPPED_COPY` when it hydrates `retryRequired`. `projectTurnRecovery` uses that copy when Retry is offered and no other notice exists.

- 3e71af4: User-facing: Restarting to install a downloaded Mac update now finishes instead of staying on Restarting.

  On darwin, electron-updater 6.8.9 MacUpdater only feeds the zip to native Squirrel.Mac during download when `autoInstallOnAppQuit` is true. The previous `false` setting left `squirrelDownloadedUpdate` false, so `completeInstallAfterDrain` → `quitAndInstall` used the deferred native `checkForUpdates` path after drain. That returns `"started"` without `app.exit` and without launching ShipIt (live: 0.5.2 still running, zip in updater cache, ShipIt logs stale). Windows/Linux BaseUpdater still keeps `autoInstallOnAppQuit` false so an ordinary quit does not install.

- Updated dependencies [6e57252]
  - @enduragent/core@0.1.8
  - @enduragent/coach@0.1.5

## 0.5.4

### Patch Changes

- b7227db: User-facing: macOS release verification and catalog extract no longer fail on large signed zips.

  Notes-only follow-on to #1075 (`4fe61753`). Signed macOS zip extract now streams `app.asar` past `unzip` stdout maxBuffer so Version Packages can ship `@enduragent/desktop@0.5.4`. Does not retarget `enduragent-desktop@0.5.3`.

## 0.5.3

### Patch Changes

- 514f5f9: User-facing: Model limits, image support, and usage costs now remain consistent while Enduragent refreshes its model information.
- e7bc80f: User-facing: Setup and Settings now list newer models, including GPT-6 Astra, Claude Fable 5.1, and Gemini 3.8 Flash.
- 07f1aa9: User-facing: Chat keeps Plan reviews and coaching choices in conversation order after reopening, with notices that return you to anything still waiting for your review.
  User-facing: After your training data syncs, the sidebar shows a compact Sync action without repeating completion details.
- bc98674: User-facing: If a chat send fails, the warning and retry sit on your message as icons, not a separate Retry button under it.
- 30d7740: User-facing: If a chat send fails, Chat keeps your message in the thread with a warning and Retry, instead of moving it into Queued messages.
- f349e78: User-facing: When the coach cannot answer, such as a rate limit, Chat pins a red notice under the header with a Retry button beside it, and the Training context sidebar again lines up with the header.
- 1c46a93: User-facing: Chat tells you when Send is still connecting, and if a draft couldn’t save it says your message is still in the box.
- 161d07c: User-facing: Chat no longer shows a leftover “Couldn’t reach the coach” line after Send turns on.
- 922c4ad: User-facing: Setup and Settings now show the latest accepted models while keeping an open model choice stable until you finish.
- 85e9979: Pin one validated model catalog snapshot per source commit across npm, GHCR, macOS, and Windows release artifacts.
- 07f1aa9: User-facing: If saving a message draft is interrupted, Chat now says the draft is still available in the current window instead of claiming an attachment failed.
- 07f1aa9: User-facing: A training data sync now stays connected if another part of the app reconnects at the same time.
- eb282e3: User-facing: When Strava hides rides, Enduragent now says Strava does not allow third-party AI tools to use that data, and links to a help page on how to get those rides.
- 45c904f: User-facing: Enduragent now starts when chat history folders were created with looser permissions, and tightens those folders so only you can read them.
- Updated dependencies [514f5f9]
- Updated dependencies [2ab873b]
- Updated dependencies [e7bc80f]
- Updated dependencies [600295a]
- Updated dependencies [922c4ad]
- Updated dependencies [07f1aa9]
- Updated dependencies [45c904f]
  - @enduragent/coach@0.1.4
  - @enduragent/core@0.1.7
  - @enduragent/coach-contract@0.1.5
  - @enduragent/coach-client@0.1.5
  - @enduragent/i18n@0.2.2

## 0.5.2

### Patch Changes

- 69d56c1: User-facing: Your daily spending cap now saves automatically when you leave the field or press Enter. Invalid or incomplete values stay unsaved so your existing cap remains active.
- 4a2012d: User-facing: Setup no longer shows a separate Claude subscription status row.
- 0bf9483: User-facing: Settings no longer shows the Training account section or athlete ID editor. Your connected account stays saved and remains manageable in Setup.
- baf483d: User-facing: Attachments and queued messages now share one rounded composer, and your latest chat message stays fully visible above it.
- 52532e6: User-facing: Your saved color palette stays selected when its name changes.
- d3b69ee: User-facing: Training sync status is now easier to scan. Successful syncs no longer show a date, and Sync now stays hidden while a sync is in progress.
- 3610880: User-facing: Telegram setup now stays collapsed until you choose Connect. Cancel or returning to Settings brings back the compact connection row.
- c75c305: User-facing: Conversation settings now show only your timezone and save a valid timezone when you leave the field or press Enter. Your existing conversation timing and history preferences stay unchanged.
- 76b59b4: User-facing: Your coach provider and model choices now save automatically. Custom model names save when you leave the field or press Enter.

## 0.5.1

### Patch Changes

- a1f4c72: User-facing: Desktop can check for and install updates again.

## 0.5.0

### Minor Changes

- a372f86: User-facing: Send /feedback plus a short note from Telegram or Desktop. It goes to the Enduragent authors, not to the coach.

### Patch Changes

- Updated dependencies [a372f86]
  - @enduragent/coach-contract@0.1.4
  - @enduragent/core@0.1.6
  - @enduragent/i18n@0.2.1
  - @enduragent/coach@0.1.3
  - @enduragent/coach-client@0.1.4

## 0.4.1

### Patch Changes

- 7d4f827: User-facing: Versions 0.3.0 and 0.4.0 cannot update themselves. Download the latest macOS installer from https://enduragent.icu/download/mac. This version and later will check for updates again.

  Packaged `app-update.yml` now points at `https://updates.enduragent.icu/`, a Cloudflare Worker that follows GitHub Releases latest/download redirects on the server and returns YAML and artifacts with no `Location` header. GitHub remains the canonical publish target. Installed 0.3.0 and 0.4.0 builds still use the GitHub URL and cannot self-heal.

## 0.4.0

### Minor Changes

- e62bd9b: Catalog desktop dialogs, file pickers, and tray copy, and render fixed coach messages in the selected language.

  User-facing: Desktop dialogs and fixed coach replies follow your language preference when translations are available. Your original conversation text stays saved.

- 9e501ea: User-facing: The desktop app now ships the system menus and the Windows installer in all 17 supported languages.
- 9c07855: User-facing: Chat, including the plan cards, notices, and the composer, now appears in your chosen language.
- 1f41fe7: User-facing: Setup, Settings, the sidebar, and past conversations now appear in your chosen language.
- 602dd8c: User-facing: The Training and Plan pages now appear in your chosen language, with counts and dates written the way your language expects.
- 3e9e0e4: User-facing: On first launch the app asks for your language when your computer's language is not one it speaks, and Settings preferences now show in your chosen language.

### Patch Changes

- 2354437: User-facing: Attached PDFs are read in full up to the size limit instead of half, and the coach is told plainly when a document was cut.
- 6454dc5: User-facing: Chat leaves space between the last coach message and the card or message box below it.
- 32a54c4: User-facing: While the coach is writing a reply, Chat shows a spinner and Coach is working… without a box around it.
- 5a9f738: User-facing: Replies now appear word by word while the coach is still writing, on ChatGPT sign-in as well as API keys.
- 784f692: User-facing: Cards above the message box now keep a consistent gap, so questions, attachments, and queued messages stay visually separate from the composer.
- d65e701: User-facing: The coach checks typed event details, success measures, training commitments, and plan changes, then asks you to confirm before using them. If a check fails, you can retry or cancel.
- c090b3e: User-facing: Saving your conversation to memory is faster and cheaper because the coach only reviews what is new since the last save.
- f09f4e4: User-facing: The coach already knows your profile and today's wellness when you start typing, so replies come faster and cost less.
- ae70f69: User-facing: If ChatGPT is still looking something up, a slow reply can retry instead of stopping on the first words. A memory save that fails during a long chat is retried after you reopen the app. Garmin labels stay on the facts they belong to.
- aff777d: User-facing: When you ask the coach about something you told it before, it finds the exact note and shows your most recent notes first.
- 47a8e77: User-facing: When the coach could not use a typed commitment, the card asking you to answer again or skip stays above the message box until you deal with it.
- 074740b: User-facing: Long conversations cost less on API-key providers because earlier messages are reused from cache instead of being resent.
- 250632d: User-facing: Chat keeps the newest message in view while a plan is being created. Status and Discard live in the Chat header.
- 025d173: User-facing: When a typed commitment needs clarifying, the Clarify your commitment card now sits right under the Plan creation progress card, next to the Build Draft button it holds back.
- f767b66: User-facing: If you close the app right after the first chat of the day, what you told the coach is still saved to memory the next time you open it.
- 35966d7: User-facing: Chat content now lines up with the message box, with no extra padding above the composer.
- 7972d4c: User-facing: Deep ride reviews load faster because the coach no longer downloads thousands of second-by-second data points it was told not to use.
- b30d963: User-facing: Long conversations recover from slow replies more reliably, and the app no longer pauses to tidy its log on every line it writes.
- Updated dependencies [5ecffcc]
- Updated dependencies [e62bd9b]
- Updated dependencies [c090b3e]
- Updated dependencies [a30364f]
- Updated dependencies [ae70f69]
- Updated dependencies [aff777d]
- Updated dependencies [f767b66]
- Updated dependencies [9c07855]
- Updated dependencies [1f41fe7]
- Updated dependencies [602dd8c]
- Updated dependencies [3e9e0e4]
- Updated dependencies [b30d963]
  - @enduragent/core@0.1.5
  - @enduragent/i18n@0.2.0
  - @enduragent/coach-contract@0.1.3
  - @enduragent/coach@0.1.2
  - @enduragent/coach-client@0.1.3

## 0.3.0

### Minor Changes

- be70e9b: Add a Language row to desktop Settings preferences.

  User-facing: Settings now has a Language choice above Units. Automatic follows your computer's language, or pick one of 17 languages for the app and the coach.

### Patch Changes

- 68151cd: The macOS release lane reads the Electron fuse constants through the package's CommonJS entry points and exits non-zero when any release stage fails.

## 0.2.0

### Minor Changes

- 4ffaf59: Add a language preference and make the coach reply in it.

  User-facing: Choose your language with /language in Telegram and the coach answers in that language. With no choice saved, the coach follows the language you write in. The desktop Settings control arrives with the next release.

### Patch Changes

- 39902fa: User-facing: A reviewed Draft can now become your active Plan. Activating closes any Plan that was running and keeps your answers with the new Plan.
- a9f8a64: User-facing: Aligned the AI setup choices with their menu heading.
- 8f6a401: User-facing: Prevented Enduragent from deleting its encryption key when credential storage cannot be safely inspected.

  Credential envelope scans now bind both vault roots before automatic Keychain key retirement and
  fail closed when either root is unsafe or changes during the scan.

- c00a360: User-facing: Prevented unsafe credential files or a changed macOS Keychain key from making saved credentials unreadable.

  Automatic key retirement now requires a bounded, stable cross-vault census, and every credential write revalidates the persisted key without user interaction.

- 09c5ca3: Refresh runtime dependencies, including XML parser security fixes and desktop updater compatibility updates.

  User-facing: This update improves the safety of imported files and refreshes the libraries used for coaching and app updates.

- b2ddccb: User-facing: Plan creation in Chat can now build a Draft from your answers, with every week and Workout laid out under your confirmed limits. The Draft keeps the answers it was built from when you edit them.
- 2e60bfc: User-facing: Kept credential recovery available when secure storage or its local inventory cannot be inspected safely.
- 78ff76f: User-facing: Prevented locked or inaccessible macOS Keychain items from deleting stored credential keys.
- ccfee17: Attach supported documents, activities, planned workouts, and images to Coach messages while keeping drafts and file processing local.
- c4d7395: Restore sent attachment cards after relaunch and harden attachment cleanup, recovery, and privacy-safe diagnostics.
- 92ca64a: User-facing: Added a standard Coach decision panel for important training choices, with custom answers, Skip, saved consequences, and relaunch recovery.

  Important coaching choices now remain blocked until answered or skipped, and interrupted continuations resume once after relaunch.

- 6f68281: Stop showing the retired file-based plan to the coach once Plans are managed in Chat.

  User-facing: Once you start creating a Plan in Chat, the coach no longer reads your old saved plan file, so its advice is based on the Plan you manage in Chat.

- b38ae00: User-facing: Coach answers can now offer a safe Continue in Plan card, resolve Workout date conflicts, retry failed handoffs without duplicates, and recover a Proposal when a local Plan save fails.

  Chat keeps typed Plan handoffs with their transcript turn, while Plan protects athlete-created Workouts and requires review before applying a new date or replacing a coach-owned Workout.

- 66579e6: User-facing: Chat safely resumes unfinished Plan handoffs after relaunch. Deleting Chat attachment data keeps delivered Plan work and its compact origin record intact.
- 21ab9fa: User-facing: Selected Workout files can now open a durable review in Plan, and Chat keeps a read-only card that returns to the same request after relaunch. Completed Plan requests can return to their exact Chat card.
- 8c20aef: User-facing: Workout handoffs from Chat now open the same reviewable Plan Proposal after retries or relaunch, while Draft and Plan-creation requests continue in their exact Plan conversation.

  Planning stores the destination artifact and request relation together, preserves date conflicts for review, and keeps delivery retryable when destination intake is temporarily unavailable.

- 7df1924: User-facing: Added a read-only Plan destination and current Plan details to Chat’s Training context.

  Planning now owns the strict current-Plan, current-week, and Workout projection used by Desktop; Chat can navigate to the relevant Plan context but cannot mutate Plan data.

- 2dee7a4: User-facing: Added read-only current Plan, current week, and Workout cards to relevant Coach answers, with one Open Plan action.

  Plan cards are host-owned typed projections, persist only their Planning reference, re-resolve against current Plan data after relaunch, and never mutate Plan, Calendar, or Training from Chat.

- dc24ae3: User-facing: Applying or rejecting a Chat-originated Plan Proposal now records the matching Chat result atomically, so relaunch cannot show a stale or contradictory handoff.

  Planning keeps revised Proposals attached to their originating request, rolls back the complete Plan change when terminal-result storage fails, and leaves calendar mirroring separate from local success.

- 1e07590: User-facing: Queued messages with only an attachment now keep that attachment when retried after reopening Chat.
- dfba9a5: User-facing: Redesigned Chat as a calmer Reading room with Training context, a clearer composer, and a Stop control that preserves partial responses.

  Stopped responses now remain in conversation history after relaunch, and the shared Coach connection stays available for the next message.

- 47e4cd2: User-facing: New chat remains available when messages are queued or the Coach is waiting for an answer, and an uncertain reset keeps the entire conversation intact.
- 8a4e3ff: User-facing: Stopped Coach responses now keep Retry clearly grouped with the interruption message and separated from queued messages.
- 7291940: User-facing: Chat keeps your reading place when a response continues while you visit another page.
- 2d09c46: User-facing: Past chats can now be permanently deleted with clear confirmation while imported activities and Plan work stay intact. Chat also keeps its safety note visible when cards stack up, orders those cards consistently, and closes the compact Training context drawer reliably from the keyboard.
- 31432c5: Keep the signed macOS backend-selection probe free of dependency deprecation output.
- 0ee56e2: User-facing: Failed macOS secure-storage setup no longer leaves an unusable encryption key behind.
- ba1b6ae: User-facing: A credential reset finished while Settings is closed no longer keeps a stale repair prompt for the next open.
- 68bf244: Read selected activity files during processing and traverse XML without recursion.

  User-facing: Importing a batch of activity files uses less memory. Deeply nested GPX and TCX files no longer interrupt the import with a stack error.

- f191262: User-facing: After a long conversation is condensed, the coach no longer re-reads the same condensed notes twice on every message that day.
- 390823a: User-facing: Activate your reviewed Draft from Chat. The coach asks you to confirm first and tells you when a running Plan will close.
- 0e37ca0: Add schema-valid Plan and populated Training inspection fixtures for isolated desktop development.
- 795fccf: User-facing: Saved queued Chat messages across app restarts, added explicit recovery actions, and now keeps a queued message visible with an error when removal cannot be saved.
- 0d27009: User-facing: Activating a Plan now double-checks the Plan it replaces, Chat-created rides reach intervals.icu as Ride events, past and completed Workouts stay untouched by later Changes, and a stopped Plan's final details keep their calendar status fresh with a Retry button.
- 7a8e703: Plan Changes now respect confirmed commitments for Supporting Events and daily choices, keep Undo consistent with kept Workouts, ignore stale typed requests after a cancel, and give typed requests enough time. Plan creation reads no longer write derived answers, the activation dialog shows the calendar window in the athlete's timezone, legacy Plan authoring is closed, ordinary chat returns after a Change, paused submissions keep the typed text, and Continue resumes a creation while a Change is pending.

  User-facing: Changing your Plan in Chat now honours your confirmed time off, keeps typed requests after a relaunch, and lets you go back to normal chat once a change is done.

- 584b01b: User-facing: Training now uses a compact ride-import control without an extra file-selection message and ends after your recent rides. Ride review shows recorded analysis without the ride-export card.
- 3627ecd: Distinguish confirmation guard refusals and returned failures from completed changes.

  User-facing: When a workout can no longer be changed, the coach explains why instead of saying it is done.

- ae481be: Visible desktop test-harness windows no longer pin the page to a fake fixed viewport, so resizing the window resizes the app.
- 9d86d76: User-facing: The coach answers first and saves notes to memory afterwards, so the first message of the day and long conversations no longer wait on housekeeping.
- 4ab3aab: User-facing: Fixed saving credentials failing with "encryption unavailable" on macOS.
- 87455a5: Replace the macOS tray popup with a native action menu and add a Settings shortcut.

  User-facing: Click the menu bar icon to open Enduragent, go to Settings, choose whether it starts at login, or quit.

- 204820a: User-facing: Credential deletion on Windows and Linux now protects another athlete’s Telegram profile and keeps credentials that cannot be restored.
- 48f6422: User-facing: Diagnostic logs now hide sensitive error text and credential-bearing URLs. Secret helper failures show an exit code and setup guidance without exposing helper output.
- f7b776b: User-facing: Review every week and Workout in your Draft in Chat before activation. You can edit your answers and rebuild while keeping the earlier Draft available for comparison.
- 8d5e9df: User-facing: Removing credentials no longer marks an environment-managed provider as needing repair.
- db15233: Use shared presentation components in Chat, Training, and Plan while retaining application-owned behavior.

  User-facing: Cards, questions, workout rows, and training summaries use consistent styling. Your conversations, training calculations, and Plan actions work as before.

- 3627ecd: Retain unsummarized conversation history after compaction failures and stop when it cannot safely fit.

  User-facing: If a conversation summary fails, the coach keeps the original context or asks you to try again instead of silently forgetting earlier goals and corrections.

- 2a2c852: User-facing: The usage log now counts cached tokens once, so the cost it shows for API-key providers matches what the provider bills.
- f3a8b51: User-facing: Adding more than five files now keeps the first five. Pasted images show as `Pasted image.png`.
- 0aec54a: User-facing: On Linux, Enduragent now starts its local service itself when none is running instead of reporting that it could not reach the service.

  Registration reads treat Linux like Windows: app-supervised with no launchd registration, unless a caller supplies an explicit registration state. The isolated development profile binding also accepts Linux, so the Linux desktop E2E job runs the same startup path as the packaged macOS fixture.

- 9ed12a5: User-facing: The Plan page can now read your unfinished Plan creation, your active Plan, and your closed Plans together.
- 3077144: User-facing: Your coach can remember decisions as you share them without saving duplicates, and find earlier versions of your stored information. Memory reads avoid repeating the athlete details already shown to your coach.
- 5ba9576: User-facing: Coach responses in Chat now use the intended compact text size and line spacing.
- 3627ecd: Clarify the training-data setup subtitle.

  User-facing: Setup now says you can connect a service or import ride files.

- 69e5ec7: User-facing: Plan approval now activates locally first, then updates only today and the next six days in Intervals with visible retry and verification controls.

  Interrupted calendar updates resume safely after relaunch without duplicating workouts.

- dcf7366: Mirror Chat-owned Plans to intervals.icu: activation, changes, and stops enqueue calendar work that runs in the background, and the Plan library reports its calendar state.

  User-facing: Workouts from a Plan you start or change in Chat now appear on your intervals.icu calendar for the coming week, and stopping a Plan removes the ones from tomorrow onward.

- ccbecf6: User-facing: Your Plan now shows whether its dated Workouts are up to date on your calendar, still updating, or waiting for a connection. You can retry a failed calendar update and check cleanup after stopping a Plan.
- 5b5a1c3: Add Plan Change previews and confirmed apply for the five Schedule intents to the coach service.

  User-facing: The coach can now show you exactly which future Workouts would change when you limit a weekday, keep a day free, avoid hard training on a day, cap your weekly hours, or cap your longest ride, and it only changes your Plan after you confirm.

- 79299e5: User-facing: Choose an eligible Workout for today from your flexible Plan, review its date, and confirm when ready. Undo returns the Workout to its undated state.
- dda55c6: User-facing: Choose an eligible workout for today in a flexible Plan after reviewing the change. Undo returns it to the undated choices.
- abd69af: User-facing: Add, edit, rename, or remove Supporting Events with a preview before changing your Plan. See the event details and Undo your latest change.
- dbc5305: User-facing: Preview and confirm supporting event changes to adjust your training around an event. Important events shorten nearby workouts, and Undo restores your previous Plan.
- 68fc766: Correct your FTP from Chat and see the power each Workout will use.

  User-facing: Choose Correct FTP in the Plan Change editor, enter your watts, and review which Workouts change and which FTP sources the coach compared before you confirm.

- 7cba66d: User-facing: Correct your FTP through a previewed Plan Change to update future workout power guidance and save your FTP. Undo restores the previous Plan values.
- ae1cbb1: User-facing: When you ask the coach to change your plan in chat, it understands weekdays, session lengths and weekly hours more reliably.
- 09ddb36: Refuse training increases in the final week before your goal event.

  User-facing: In the final week before your goal event, you can reduce your training but cannot add longer or harder workouts before the event.

- c2d5ea2: Preview and apply Plan Schedule changes from Chat.

  User-facing: Ask for one schedule change to your active Plan, such as a shorter Wednesday or a free weekday, review the exact Workouts it would touch, and apply or cancel it.

- 6eb0b3a: Show why Plan Changes are paused when training data is stale.

  User-facing: When your training data has not synced for over a day, Chat tells you Plan Changes are paused, keeps your pending preview safe, and lets you know when sources are available again.

- 60a0354: Pause Plan Changes while synchronized training is older than 24 hours.

  User-facing: If your connected training data has not synced for more than a day, Plan Changes wait until you refresh the connection, so the coach never changes your Plan on stale information.

- ee26271: User-facing: Type a change while reviewing your Plan changes to preview it before confirming. Requests that cannot be handled explain why, and separate changes must be requested one at a time.
- 841763b: User-facing: You can preview a Plan change from a written request. Ask for one change at a time and confirm the preview before your Plan changes.
- 1f1cdbc: Prepare Undo for the latest applied Plan Change as a previewed inverse.

  User-facing: The coach can now work out the exact opposite of your latest applied Plan Change so you can review and confirm it before anything moves back.

- 918f2ae: Undo the latest applied Plan Change from Chat after reviewing the exact reverse.

  User-facing: Your latest applied Plan Change now has an Undo button. It shows you exactly what would move back, leaves completed and past training alone, and changes nothing until you confirm.

- 7d87aae: Add Plan closure, automatic completion after the final day, and final history reads to the coach service.

  User-facing: Your Plan finishes on its own the day after its last week ends, and the coach keeps its final training readable.

- 2871fe2: Add the Stop Plan dialog, closed Plan history reading, and host-driven completion to the Plan page.

  User-facing: You can stop your active Plan from the Plan page, and every closed Plan keeps its final training readable in the library.

- 4cb231f: User-facing: Add or skip a GPX/FIT Race Course while creating a Plan, recover from invalid or elevation-free files, and recalculate Drafts without changing the active Plan.
- 4f47a7a: User-facing: Review the exact limits understood from your written commitments before confirming them. You can clarify or cancel a correction, and your last confirmed limits stay in place until you confirm.
- 383312b: Block Plan activation until written commitments are acknowledged.

  User-facing: When you type fixed commitments or time off that the Draft could not fit into Workouts, the Plan waits for you to confirm those limits before it activates.

- e7e53cf: User-facing: Your written scheduling limits and time off now shape your plan after you confirm them. Unclear limits wait for clarification, and cancelling a correction keeps your previous limits.
- 972adbe: User-facing: Start creating a training Plan by chatting with the coach: confirm your goal and what success means, and pick up where you left off after restarting the app.
- 918600a: User-facing: Answer the essential Plan questions one at a time in chat by picking from clear choices or writing your own answer, change an earlier answer with Edit, and come back later to pick up where you left off.
- 9a9665f: Add a confirmation before discarding unfinished Plan Creation work in Chat.

  User-facing: Discard an unfinished Plan you started in chat without affecting your current Plan or your chat history.

- b33490d: User-facing: Choose a Plan start date in a compact calendar, review full or short-block consequences, safely retry recalculation, and approve the completed Draft.
- 07b0a8d: User-facing: The active Plan now shows race-day Form and goal feasibility at a glance, with clearer race-week and readiness details. Ended Plans can open their saved coach conversation as read-only history.
- 851e7eb: User-facing: Added manual and Intervals FTP resolution to Plan creation, including source precedence, retry recovery, and automatic return to Draft planning.
- 36e7041: User-facing: Plan now keeps an immutable change history and lets you undo only the newest eligible future coach-owned Workout change.
- 696f1d4: Plan-in-Chat surfaces now follow the prototype: question cards carry Later in the header, the progress card shows Discard as a button, choice rows omit filler details, the availability weekdays are a labelled fieldset, Draft and Change cards use the prototype's spacing and status pills, compact layouts stack facts, and scroll areas no longer show permanent scrollbars.

  User-facing: Plan cards in Chat use consistent dates, shorter choices, and clear calendar status. Repeated notices and labels have been removed.

- 5da0e88: User-facing: A Plan saved before Plans moved to Chat now appears in the Plan library as a read-only closed Plan, so its name, goal and target stay visible.
- c03d713: User-facing: Added a dedicated coach conversation inside Plan, including streamed replies, queued follow-ups, Stop and retry recovery, and reviewable Draft creation and revision.
- 75065a2: User-facing: Plan changes now show an exact before-and-after Proposal with its evidence, and require explicit approval before changing future training.

  Proposal revisions preserve the active Plan until approved, stale changes are revalidated, rejected changes leave the Plan untouched, and malformed changes cannot apply.

- b02a1e8: User-facing: Plans now end automatically after their final date and let athletes record the race as Completed or Not completed without changing their saved Plan.
- a0c3913: User-facing: Added a Plan workspace that starts planning with the coach and highlights decisions that need attention.
- 2d526d8: Plan creation in Chat starts from the `/plan` command in the composer; the Chat surface no longer shows a Start a Plan button. Pressing Enter on an exactly typed slash command sends it immediately.

  User-facing: Type /plan in the chat box to start a Plan. The Start a Plan button in Chat is gone; the Plan page keeps its own.

- 5f707bc: Move planned Workout archive export to Plan and remove the Plan preview and aggregate adherence display from Training.

  User-facing: Export your planned workouts from the Plan page, right under this week's workout list. The Training page no longer shows the plan preview or the adherence percentage.

- 6546ba5: User-facing: Active Plans can now show one automatic, score-free review of the latest completed week after a successful sync.
- 697f674: User-facing: A workout sent from Chat can now become a reviewable Plan addition, and the newest eligible addition can be undone from Plan history.
- 6622b6a: User-facing: The active Plan now highlights workouts changed directly in Intervals and asks whether to adopt the edit or restore the Plan workout.

  Outside edits are never silently overwritten, and failed restores remain visible for retry until Intervals is verified.

- 036ebce: User-facing: The active Plan now shows whether this week’s workouts were completed as planned, adjusted, moved, missed, or extra, and asks before counting an uncertain activity match.

  Workout decisions remain local, survive relaunch, and never change Intervals pairings.

- 41f33ec: User-facing: Once you start a Plan in Chat, the app remembers that Chat owns your Plans, even after restarts, backups, or restores. The app no longer copies an older saved Plan into its records at startup, and the old Plan page no longer shows a separate calendar update box.
- 391ff3f: User-facing: The coach reads a shorter set of instructions on every message, so each reply costs a little less. Power is now called weighted avg power everywhere, and the coach no longer rejects realistic FTP values.
- 8efe207: User-facing: Hardened the macOS credential key against access-control changes by other local applications.

  The native Keychain backend now preserves and validates the protected owner ACL while retaining prompt-free Team-ID access.

- e209128: User-facing: Prevented unsafe credential-key replacement when local credential files cannot be inspected consistently.

  The macOS binding now scopes every key operation to the default Keychain and deletes only the exact validated Enduragent item. A failed envelope inspection no longer masquerades as a pending key deletion during recovery. Automatic key retirement now syncs both vault directories before proving that no dependent envelope survives. Ordinary credential removal revalidates the exact Keychain key without creating a replacement, a missing-key recovery state now offers a non-creating Retry action, and an explicitly removed legacy Telegram envelope no longer requires a missing custom key.

- 6619d98: User-facing: Prevented macOS Keychain password and reset dialogs during credential startup and recovery.

  Enduragent now preserves old or unavailable credentials for explicit inline recovery and never invokes Electron `safeStorage` on macOS.

- 031bdb4: User-facing: Closing Settings while credentials are being removed no longer blocks setup until Settings is reopened.
- a5a366f: User-facing: Stopping a Chat response or losing connection now keeps the interrupted message retryable and sends later queued messages once, in order.
- eba82b9: User-facing: Chat recovery now survives repeated connection losses without duplicating your message after relaunch, while preserving every partial and completed Coach response.
- 7166ed1: User-facing: Prevented “Remove all credentials” from following redirected credential folders.

  The full reset now validates both credential vault roots before removing any encrypted credential or shared Keychain key.

- 0b1f72d: User-facing: Chat now rechecks attachment compatibility after you change coach models. An unsent attachment draft stays visible until starting a new conversation has safely cleared it.
- eb6ca3b: User-facing: “Remove all credentials” now completes reliably on Windows.
- b60e591: User-facing: Removed the What’s new window from Desktop settings.
- 2567965: User-facing: Plan coach conversations now collect durable training inputs, show a reviewable summary, and create a complete structured Draft before anything can activate or reach the Intervals calendar.

  The Plan composer stays at the bottom, optional Race Course attachment lives inside it, and interrupted intake saves recover from the conversation after relaunch.

- f98673e: User-facing: Fixed “Remove all credentials” after an uncertain credential deletion.

  The explicit full reset remains visible and bypasses the per-credential repair lock while other destructive actions remain blocked.

- 8f7ee84: User-facing: Official Desktop releases now send a once-daily installation heartbeat containing only the fixed Enduragent Desktop product label, a random installation ID, app version, and platform. Set `ENDURAGENT_NO_USAGE_PING=1` before launch to disable it without disabling update checks.
- 2780350: User-facing: Chat now restores a stopped Coach decision response without a blank message or completed styling, and waits to show the saved choice until its continuation finishes.
- 88dab94: User-facing: Saved credentials are no longer deleted when the macOS Keychain cannot confirm their encryption key.
- a438015: Move the Strava restricted-activity repair instructions from Training to Settings.

  User-facing: The "How to fix this" link for rides hidden by Strava now opens Settings, where the repair instructions live.

- 82f823b: User-facing: The sync status in the sidebar no longer cuts off mid-word.
- 7caeca5: User-facing: Training week labels now show both years when a week crosses New Year. The weekly chart and its data table use the same name for screen readers.
- b285eb8: User-facing: Telegram setup now always offers Create when no verified bot is connected, and Create repairs stale local Telegram setup from another athlete home.

  Add a disposable macOS development launcher that binds fresh Electron and athlete data roots before the visible unsigned app starts.

- a26ed6a: User-facing: Find your unfinished Plan creation, active Plan, and closed Plans together on the Plan page. Start or continue creating a Plan and return to Chat from there.
- 3627ecd: Prepare explicit Astra selection on the public OpenAI API while retaining existing default models and restricting unverified subscription transports.

  User-facing: You can explicitly choose Astra with an OpenAI API key. Existing model choices stay unchanged, and unavailable cost estimates are not shown as known prices.

- 63a0f54: User-facing: When the coach looks up your recent activities or wellness, it now reads only the fields it needs, so those checks cost fewer tokens and long date ranges no longer flood a reply.
- 4018b25: Keep Training History freshness and calendar windows anchored to the current successful sync and the athlete's active timezone.

  User-facing: Training History now stays current after a successful sync that finds no new data, and its week boundaries follow your active timezone without requiring a restart.

- f65201d: User-facing: Training History now marks only the dates affected by dropped activities as incomplete. Open weeks and comparison callouts no longer claim totals for days that have not finished.
- 0db1852: User-facing: Training dates and ride times now follow your computer's regional format.
- c8f3f56: User-facing: The Training page now matches its approved design: week controls sit in the page bar, each ride shows its day, name, distance, time, and Load on one line, and Ride review groups key stats under their own heading.
- ca163a7: Keep last-recorded Training history during temporary storage failures, preserve selected rides unless refreshed history proves they were removed, and fence ride analysis cache invalidation against late results.

  User-facing: Training now keeps your last recorded history during temporary refresh problems. Ride review no longer closes or reuses out-of-date analysis when refreshed data cannot prove a ride was removed.

- f19225f: User-facing: Training now shows refresh failures and incomplete data without hiding them behind older successful sync details. The sidebar also keeps the exact sync outcome visible and announces it accessibly.
- 11efd16: User-facing: Training now reflows cleanly at the minimum window size and keeps ride callouts readable.
- 5b53e73: Replace the legacy Training panel stack with a week-first summary, six-week riding trend, recent-ride callouts, and inline Ride review.

  User-facing: The Training page now leads with your week: riding time, rides, distance and Load, a six-week trend, and your recent rides with the ride you should look at first. Ride review opens right on the page.

- 6619d98: User-facing: Hardened macOS credential protection by removing unauthenticated helper access and requiring the signed Enduragent host for native binding calls.

  Replaced the separately invokable Keychain helper boundary with a main-process native binding and hardened Electron runtime entry points.

- e94cd93: User-facing: A credential removal that fails partway no longer shows providers as active when the daemon has already dropped them.
- 11950d6: User-facing: Updated the conversation archive list and reader to the new interface system.
- 93cc0a6: User-facing: Updated chat cards, shortcuts, queued messages, and confirmation dialogs to the new interface system.
- 12d09bf: User-facing: Updated the coaching conversation, composer, history controls, and slash-command menu to the new consistent component system.
- 2ae4280: Added a local component foundation while preserving the existing runtime palette system and Tailwind migration boundary.
- 2ae4280: User-facing: Added a consistent accessible local component foundation for desktop buttons, cards, dialogs, selects, popovers, tooltips, and menus.
- 20144c2: User-facing: The desktop app now uses the Inter typeface, with real tabular figures so numbers in tables and metrics align at every weight; monospace surfaces use Geist Mono.
- 2f94075: User-facing: Fixed overlapping and clipped desktop controls in compact layouts.

  Restored palette swatch sizing, archive row flow, release-note centering, and opaque chat controls.

- 04f52c2: User-facing: Completed the new interface migration and standardized all desktop controls.
- c30e606: User-facing: Updated setup menus, labels, and status controls to the new interface system.
- 2dbcfc8: User-facing: Improved keyboard, touch, and screen-reader access for desktop help and slash-command popups.
- daf701b: User-facing: The desktop interface now uses a consistent Primer-based type, spacing, control, radius, and contrast system.
- 131343b: User-facing: Updated settings controls, palettes, forms, and status panels to the new interface system.
- a6b5a20: User-facing: Updated the desktop shell, page headers, and shared confirmation controls to the new consistent component system.
- 795ec2a: User-facing: Updated the desktop sidebar, navigation, sync status, and update action to the new consistent component system.
- 4afb4b2: User-facing: Updated training summaries, progress tables, wellness trends, and export controls to the new interface system.
- e5ee01b: User-facing: Updated ride distributions and power-to-heart-rate analysis to the new interface system.
- b7af11c: User-facing: Updated ride lists, ride summaries, intervals, and best-effort analysis to the new interface system.
- 5691c18: User-facing: Updated the menu-bar status window to the new interface system.
- f907e22: User-facing: Removing all credentials no longer leaves the setup screen locked until restart.
- b5cb428: Add certificate-independent Windows release signature verification scaffolding.
- 7e4e18c: Add the Windows release envelope: release planner, asset verifier, operator upload script, Windows-aware desktop release transaction, and the dispatch-only Windows verification workflow. Authenticode verification is a pending W19 hook.
- 6279da3: Windows release lane: builder config accepted by electron-builder 26.15.3, workflow refuses to mark assets while Authenticode is pending, upload script binds the release tag commit, refuses drafts and prereleases, preflights the upload record, and the verifier binds the blockmap to the installer bytes.
- dec7537: Roll back Windows release assets when the release stops being latest during the upload and record workflow verification as a release asset instead of editing the release body.
- e9d505a: Windows release lane: the uploader requires local Authenticode verification and a real publisher DN before any release mutation, records partially uploaded assets on failure, and refuses an upload record inside the artifact directory; the verification workflow runs on `windows-latest` and binds the installer's sealed release commit; the updater round-trip recomputes blockmap chunk checksums against the installer bytes.
- e1f04b5: Wire Windows updater plumbing: platform-gated update eligibility with Windows present but inactive, disableWebInstaller on the updater, and a pure N-to-N+1 Windows updater round-trip verifier with a negative-scenario harness. Windows update activation and Authenticode publisher checks stay pending until the first signed release.
- a3a410d: Windows release upload: uploads read-only copies of the exact verified bytes and reconciles GitHub asset digests against them, verifies the packaged `app-update.yml` publisher and seals its digest into the installer provenance, and refuses uploads to a release that is not the repository's latest.
- Updated dependencies [39902fa]
- Updated dependencies [09c5ca3]
- Updated dependencies [b2ddccb]
- Updated dependencies [2d0128c]
- Updated dependencies [b38ae00]
- Updated dependencies [66579e6]
- Updated dependencies [8c20aef]
- Updated dependencies [d6d960f]
- Updated dependencies [dc24ae3]
- Updated dependencies [2d09c46]
- Updated dependencies [68bf244]
- Updated dependencies [f191262]
- Updated dependencies [3627ecd]
- Updated dependencies [48f6422]
- Updated dependencies [f3a8b51]
- Updated dependencies [9ed12a5]
- Updated dependencies [3077144]
- Updated dependencies [ae1cbb1]
- Updated dependencies [918600a]
- Updated dependencies [9a9665f]
- Updated dependencies [07b0a8d]
- Updated dependencies [c507634]
- Updated dependencies [e649a25]
- Updated dependencies [f6cacbb]
- Updated dependencies [b02a1e8]
- Updated dependencies [b87174d]
- Updated dependencies [3ad0c39]
- Updated dependencies [a52086c]
- Updated dependencies [6546ba5]
- Updated dependencies [a5a366f]
- Updated dependencies [eba82b9]
- Updated dependencies [2567965]
- Updated dependencies [a415177]
- Updated dependencies [3627ecd]
- Updated dependencies [4018b25]
- Updated dependencies [f65201d]
- Updated dependencies [ca163a7]
- Updated dependencies [5b53e73]
  - @enduragent/coach-contract@0.1.2
  - @enduragent/coach@0.1.1
  - @enduragent/coach-client@0.1.2
  - @enduragent/core@0.1.4

## 0.1.5

### Patch Changes

- fb370fb: User-facing: Saving a timezone now keeps the timezone and its pin together, so Enduragent cannot lose the saved choice between two separate writes.
- 10678ab: User-facing: Delete buttons in setup and settings now sit at the same weight as the buttons beside them and differ only in colour, the confirm button in a delete prompt is a filled red so it never reads as the same control as Cancel, and buttons, links and dropdowns across setup and settings show the hand cursor on hover.

  Danger is a colour, not a button weight. The renderer now exports exactly two danger constants: `BUTTON_DANGER_QUIET_SM` at the quiet weight (no border, transparent background) for every in-row destructive action, and `BUTTON_DANGER_SOLID_SM` at the solid weight for the confirm button in `InlineConfirmation`, where a fill keeps the destructive action distinguishable from Cancel without relying on colour alone. `surface.module.css` `.dangerous` mirrors the quiet variant so the Reset conversation button matches without migrating that file to Tailwind.

- 85fd087: User-facing: Fixed Desktop startup when an existing Intervals refresh cannot be saved.
- be36645: Log renderer and child-process crashes from the desktop main process and start Electron's crash reporter with local-only minidumps (`uploadToServer: false`). Fields are collapsed to one stderr line, query strings and fragments are dropped from the crashed URL, and oversized values are truncated.
- 63637ca: User-facing: The native window title bar now follows the appearance you pick in Preferences, so a dark app no longer sits under light window chrome.
- 7438087: User-facing: The first launch after installing no longer reports a fully-configured install as unconfigured — setup status now retries while the coach is still starting, shows a neutral "Checking setup…" state until it is known, and the Training page keeps reporting ride imports once setup is complete.
- d7dc601: User-facing: Enduragent now uses this computer's timezone by default and refreshes it every time it starts, so a machine that moves zones no longer coaches on the old one. Save a timezone yourself in Settings → Conversation & time and Enduragent keeps that one from then on. COACH_TZ still owns the timezone when it is set.
- 73269ae: User-facing: Settings now shows the coach Provider row's title and its active-route detail on separate lines instead of running them together.
- 381ea8a: User-facing: Removing an additional Telegram user now asks for confirmation and explains that the user loses access until re-added by sender ID.
- 479180d: Ship the `en-US` Chromium locale pak in the Windows package. `electronLanguages: [en]` matched nothing under app-builder-lib's inverted prefix filter, so every locale pak was deleted from `win-unpacked/locales/` and Blink null-dereferenced in `Locale::DefaultLocale` the first time a renderer wrote a value into a number input. The Windows package verifier now requires a present, non-empty `locales/en-US.pak` and rejects any other locale entry.
- a0571e3: Verify the Windows installer envelope and retained application tree with native Node.js tooling, and emit immutable SHA-256 package evidence without relying on a machine-installed archive utility.
- a0571e3: User-facing: Uninstalling Enduragent on Windows now removes both owned login-start registry values while preserving athlete data and desktop settings.
- b4c0197: User-facing: The Windows app now enforces the update downgrade floor; previously it was silently inactive on Windows.

## 0.1.4

### Patch Changes

- f59bf52: User-facing: Deleting the Telegram connection now completes while offline and cancels any pending pairing.
- 4555c74: User-facing: Connecting intervals.icu now repairs an outdated saved Athlete ID when the copied key verifies the current training account, instead of rejecting a valid key.
  User-facing: Setup now tells you to copy the intervals.icu API key again when the clipboard is empty, instead of saying intervals.icu rejected it.
- 4555c74: User-facing: Setup is now its own full-window screen that opens first and stays up until you answer all three required questions — what powers your coach, Intervals.icu, and your injury status. Telegram remains available there as an optional connection.

  The desktop Shell renders the setup gate instead of the sidebar and views while setup is required, so the chat surface is unmounted rather than hosting an in-thread setup card. Credential repair stays reachable inside the gate through the shared credential feedback block.

- 4555c74: User-facing: Setup no longer asks whether a clinician has cleared you — an injury answer alone completes the injury question.
- 846b0d8: User-facing: Claude Code now starts only for Claude work and uses a private Enduragent folder with none of your files.

## 0.1.3

### Patch Changes

- 00402f8: User-facing: Desktop update checks now recover from stalled network requests instead of remaining stuck indefinitely.
- 3e8fbe5: User-facing: Added optional Telegram bot setup directly to the desktop Chat setup screen.
  User-facing: Moved required desktop setup into Chat and kept it available in Settings for recovery.

  Setup now stays in Chat until the coach is ready and remains available at the top of Settings for credential and training-data recovery.

  Desktop setup readiness is rechecked from durable runtime state on every launch, and chat actions fail closed until the provider, training data, and saved safety intake are ready.

  Chat setup can connect a Telegram bot from a copied BotFather token and safely delete its connection from this Mac, and always keeps pairing and access management in Settings.

- a45d3bb: User-facing: Enduragent now exits safely instead of hanging indefinitely when background cleanup cannot finish.
- d020f92: User-facing: Connect Intervals.icu by copying your API key - no typing it into the app.
- 9eadc87: User-facing: Delete your Intervals.icu connection from Chat or Settings, and reconnect any time with a copied API key.
- e1c4786: User-facing: Desktop now checks for updates every six hours while running, in addition to checking at startup.
- a6a2cf4: User-facing: Desktop now asks you to quit and reopen the app when an update check cannot safely continue, instead of offering a retry that cannot run.

  Invalidate timed-out updater generations, fence late completions, and keep automated and manual checks disabled until process restart after timeouts or updater startup failures because the native macOS updater does not expose a supported instance reset.

- da84213: User-facing: Desktop update actions now wait for in-progress Settings changes to finish before restarting the app.
- 41fe0aa: User-facing: Telegram bot management is now delete-and-reconnect - delete the connection, then connect a new bot with a copied token.

## 0.1.1

### Patch Changes

- 0da7580: User-facing: Desktop now uses the Enduragent logo as its app icon and has a simpler sidebar with clearer training-data sync status.

  Replace the default packaged application icon with the website mark, remove sidebar surfaces that duplicate Chat navigation or expose internal process state, and label successful refreshes as "Training data synced."

## 0.1.0

### Minor Changes

- Start the independent desktop SemVer sequence and bind packaged application identity, update metadata, signed artifacts, and native update acceptance to that version.

## 0.0.3

### Patch Changes

- 718e34e: Add a one-time, fail-closed macOS release genesis path that proves the signed, notarized updater envelope without weakening routine baseline continuity checks.

## 0.0.2

### Patch Changes

- d22fb9a: User-facing: ChatGPT sign-in now finishes promptly after browser approval, shows clear progress, supports cancellation, and can retry coach activation without another login.
- 0115dfe: Preserve closed configuration-readiness failures through app-supervised utility termination without retrying terminal configuration errors.
- b4e5365: Let Desktop start from an existing configuration that omits `data_dir`.
- 78971cb: Adds boundary-scoped archived conversation reads (list plus a cursor-namespaced page reader) through the durable transcript store, daemon RPC registry, main-process IPC, and the validated preload bridge. Current-conversation hydration is untouched; the archived surface has no composer, retry, or resume path. Protocol version moves to 11 because the wire method set grew.
- 2e61329: Add curated and custom model selection, write-only endpoint overrides, explicit provider activation, and retry-safe non-secret Setup drafts.
- 2e437f8: Add the privileged Desktop Telegram control plane with serialized suspend, resume, and generation-drain authority; truthful mutation outcomes; and one home-bound encrypted token-and-bot profile without exposing token material to the renderer.
- 2e437f8: User-facing: Added an optional Desktop-hosted Telegram bot with private pairing, local-only availability, and separate Telegram chat history.

  Added main-only clipboard capture, a strict redacted mutation contract, a coherent encrypted bot profile, visible replacement controls, background startup, transient sleep/resume handling, and generation-drained token replacement for Desktop Telegram setup.

- 810b29e: Add bounded, cursor-stable transcript pagination for the canonical Desktop conversation across the durable store, daemon RPC, main-process IPC, and validated preload bridge.
- 2e437f8: User-facing: Desktop now starts with a fresh Enduragent profile and leaves old npm-library data untouched.

  Removed the obsolete automatic home migrator from local coach startup and made first-run Desktop configuration independent of the old npm home.

- d1e548d: Read intervals.icu credentials live in Reference layer sync so automatic training-data sync picks up a key entered during Desktop onboarding.
- 1fd7ebc: User-facing: Fixed Desktop Telegram turning itself back on after the user chose Turn off.

  Treat the stored power choice as authoritative across status polling, reconciliation, restart recovery, pairing cancellation, and pairing-lease races while preserving the configured bot and paired primary user for a later explicit Turn on.

- 24437a7: User-facing: Telegram setup now explains how to recover when secure token storage or Keychain access is unavailable without changing the current bot.

  Preserve closed secure-storage refusal reasons across the Desktop process boundary, refuse unencrypted token storage, and emit stage-and-reason-only local diagnostics without exposing credential details.

- Updated dependencies [8ac6eec]
- Updated dependencies [4f99951]
- Updated dependencies [a6f259c]
- Updated dependencies [ec24061]
- Updated dependencies [d22fb9a]
- Updated dependencies [4655bd1]
- Updated dependencies [f76081e]
- Updated dependencies [fc9ed36]
- Updated dependencies [d36c593]
- Updated dependencies [180df32]
- Updated dependencies [e20ada6]
- Updated dependencies [8619dc3]
- Updated dependencies [ea56807]
- Updated dependencies [68e2a75]
- Updated dependencies [61a8940]
- Updated dependencies [0115dfe]
- Updated dependencies [b4e5365]
- Updated dependencies [78971cb]
- Updated dependencies [a42fb2c]
- Updated dependencies [2e61329]
- Updated dependencies [1977c1b]
- Updated dependencies [2e437f8]
- Updated dependencies [67369bb]
- Updated dependencies [810b29e]
- Updated dependencies [e932ede]
- Updated dependencies [d6213bb]
- Updated dependencies [2e437f8]
- Updated dependencies [517a34f]
- Updated dependencies [9f9d8c2]
- Updated dependencies [51cd022]
- Updated dependencies [00ee9f4]
- Updated dependencies [e09a645]
- Updated dependencies [2e437f8]
- Updated dependencies [037a09a]
- Updated dependencies [68821e7]
- Updated dependencies [3553f83]
- Updated dependencies [10c6d16]
- Updated dependencies [9a7961c]
- Updated dependencies [22364df]
- Updated dependencies [67174e9]
- Updated dependencies [0d1ad65]
- Updated dependencies [a5b415b]
- Updated dependencies [56b2f24]
- Updated dependencies [aebc383]
- Updated dependencies [118c2a6]
- Updated dependencies [89a6522]
- Updated dependencies [0afbcad]
- Updated dependencies [b25c3c1]
  - @enduragent/coach@0.1.0
  - @enduragent/coach-contract@0.1.1
  - @enduragent/core@0.1.3
  - @enduragent/coach-client@0.1.1
