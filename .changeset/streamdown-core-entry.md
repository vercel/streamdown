---
"streamdown": patch
---

Add a `streamdown/core` entry that does not import `rehype-raw` (and its `hast-util-raw`/`parse5` dependencies), so apps that never render raw HTML no longer bundle them. The `streamdown` entry is unchanged and still renders raw HTML by default. Raw HTML detection no longer imports `rehype-raw`; to use `rehype-raw` with `streamdown/core`, register it with `registerRawHtmlPlugin`.
