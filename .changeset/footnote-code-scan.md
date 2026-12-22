---
"streamdown": patch
---

Ignore footnote syntax (`[^...]`) inside inline code spans, fenced code blocks, and indented code blocks when splitting markdown into blocks, and scan incrementally from committed checkpoints on streaming updates instead of rescanning the full reply on every chunk.
