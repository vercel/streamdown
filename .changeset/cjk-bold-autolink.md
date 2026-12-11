---
"@streamdown/cjk": patch
"remend": patch
"streamdown": patch
---

Keep bold, italic and strikethrough around a bare URL followed by CJK punctuation. `**https://example.com/**、続き` now links to `https://example.com/` in bold instead of linking to `https://example.com/**` with the asterisks showing, and `~https://example.com/~、続き` is struck through unless `singleTilde` is `false`. remend gets an opt-in `cjkAutolinkBoundary` option that ends bare URLs at the same CJK punctuation, which Streamdown turns on with `plugins.cjk`, so streaming no longer adds a closing `**` that turns the rest of the text bold. Without the option remend follows GFM and keeps URLs going past CJK punctuation.
