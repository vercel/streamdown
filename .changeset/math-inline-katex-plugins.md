---
"@streamdown/math": minor
---

Inline `rehype-katex` and the `remark-math` syntax extension so `katex` can be upgraded to `^0.19.1` (GHSA-238p-pmpm-9mq7) without overrides. Make sure your `katex/dist/katex.min.css` import resolves to KaTeX ≥ 0.18, which prefixed its internal CSS classes.
