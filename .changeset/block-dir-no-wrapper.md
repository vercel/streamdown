---
"streamdown": patch
---

Stop wrapping blocks in a `display: contents` element when `dir` is set in streaming mode. `dir` is now applied to the rendered block elements, so block spacing, first/last-child margins and the caret position match the output without `dir`.
