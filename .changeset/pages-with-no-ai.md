---
"@enduragent/desktop": patch
"@enduragent/desktop-renderer": patch
"@enduragent/i18n": patch
---

User-facing: Once an AI is connected, an empty Coach shows a few questions to try, and one click sends one.
User-facing: While your first rides sync, Coach's Training context and the sidebar say "Syncing rides…"; with no training data, the sidebar says "No training data yet".
User-facing: With no AI, Activity review asks you to choose one for the coach's verdict, and Choose AI takes you to where you choose it in Coach.
User-facing: With no AI, the Plan limits step says to choose one below to turn typed limits into chips; Skip still builds your Plan.

ADR-0095 Slice 6 (Boards 6a, 6b, 7a, 7b). `coachSetupView` gains `starters` (with-rides once training data is connected, without-rides before, only for an empty conversation with a saved AI and nothing waiting). `StarterPrompts` sends through the composer's `chatActions.submit`, so a starter joins the chat queue. "Syncing rides…" reads the existing first-sync state. Choose AI is a one-shot store request, stored only while `coachSetupView().chooser` names a surface, and only that surface takes it: the Setup row opens the Board 2 picker, and the ai-needed reply scrolls into view and focuses its first AI choice. The limits line shows only while a chooser is on screen, and has no button of its own. Activity review re-reads the shown ride's review when an AI turns ready. The old `activity.review.verdict.noModel` copy leaves every catalog.
