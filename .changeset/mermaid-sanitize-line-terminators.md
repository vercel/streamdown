---
"streamdown": patch
---

Avoid quadratic scans in hardened Mermaid source sanitization on long runs of blank lines or Unicode line separators (`\u2028`, `\u2029`). Comment and style statement matching no longer lets leading whitespace span line terminators.
