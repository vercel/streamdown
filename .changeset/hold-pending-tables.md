---
"remend": patch
"streamdown": patch
---

Add opt-in `pendingTables` handling to hold a streaming table until its delimiter row is complete, instead of showing raw pipes. Streamdown reveals the held rows when `isAnimating` becomes false.
