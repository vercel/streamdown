---
"@streamdown/mermaid": minor
---

Support Mermaid 12 by widening the `mermaid` dependency range to `^11.17.2 || ^12.2.0`. Mermaid 12.2+ depends on KaTeX 0.18, which resolves GHSA-238p-pmpm-9mq7 for consumers that install it.
