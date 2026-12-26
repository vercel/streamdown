---
"streamdown": patch
---

Keep content inside its HTML element while streaming when the HTML block holds more than one tag. Text could leave a `<details>` or `<div>` when another element such as `<br>` stood above it, when two of the same element opened together, when a new element opened right after the previous one closed, when code or a comment inside it contained the closing tag, or when a quoted attribute contained a `>`.
