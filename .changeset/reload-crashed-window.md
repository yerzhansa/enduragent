---
"@enduragent/desktop": patch
---

User-facing: If the app window goes blank because its page crashed, opening the window again from the Dock, the tray or the Start menu now brings the app back instead of the same blank window.

When the main window is reopened and its web contents report a crashed renderer, `mainWindow.show()` reloads the page through `reloadRenderer` for the ready Coach generation. If the reload is refused, the window is destroyed so the same call builds a new one. While the Coach is not ready, the crashed window is left for the Coach recovery reload or the next reopen.
