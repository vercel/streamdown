---
"@streamdown/cjk": patch
"remend": patch
---

Keep bold, italic and strikethrough around a bare URL followed by CJK punctuation. `**https://example.com/**、続き` now links to `https://example.com/` in bold instead of linking to `https://example.com/**` with the asterisks showing, and streaming no longer adds a closing `**` that turns the rest of the text bold.

Extract trailing delimiters with a backwards scan to avoid quadratic processing of attacker-controlled URL paths containing long non-trailing marker runs before CJK punctuation.
