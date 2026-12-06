---
"cycling-coach": patch
"@enduragent/desktop": patch
"@enduragent/core": patch
"@enduragent/coach": patch
---

User-facing: If you stop a reply while the coach is renewing your ChatGPT sign-in, the coach now keeps the renewed sign-in, so the next reply no longer asks you to sign in again.

Fixes P3-S3 from the release #1420 verification. Both Codex token readers (`refreshWithReauthConfirmation` in core, `createAccessTokenReader` in coach) no longer pass the turn's abort signal into `refreshCodexToken`. The token endpoint spends the old single-use refresh token as soon as it receives the request, so aborting the request lost the rotated token and the next turn hit `RefreshTokenReusedError`. The request now finishes (still bounded by the 30 s token timeout) and its result is saved; a turn that is already stopped never starts a refresh, and the 2 s reauth wait still ends at once on stop.
