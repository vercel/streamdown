---
"streamdown": patch
---

Avoid extra React commits when Markdown content changes without a change in animation state. Pending text animations still finish before their spans are removed.
