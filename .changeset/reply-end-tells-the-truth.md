---
"@enduragent/desktop": patch
---

Keep in the saved message how its reply ended and which notes it saved. A reply that the AI ends without a proper end is a cut reply, and one without text is a failed reply.

User-facing: When a reply is cut off before its end, Chat now says so and offers Retry and Discard, also after a restart.
User-facing: When the coach saves a note and then fails to answer, Chat now says that the note was saved, and Retry no longer saves the same note again.
User-facing: When the coach answers and saves a note at the same time, Chat now keeps the answer. Before, "I ran out of steps…" could take its place.
User-facing: After your AI refuses a message, Chat and Settings now say that it refused, not that it didn't answer a test message.
