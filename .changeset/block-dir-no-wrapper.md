---
"streamdown": patch
---

Stop wrapping blocks in a `display: contents` element when `dir` is set in streaming mode. An explicit `dir` is now applied to the root container, matching static mode, and `dir="auto"` applies the detected direction directly to the rendered block elements (including standalone images and tables), so block spacing, first/last-child margins and the caret position match the output without `dir`.
