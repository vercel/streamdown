---
"@streamdown/mermaid": major
---

Upgrade to Mermaid 12 (`mermaid@^12.2.0`) and drop Mermaid 11. Mermaid 12.2.0 is the first 12.x release that depends on a patched `katex` (`^0.18.0`), so consumers no longer need overrides or a duplicate Mermaid copy.

Breaking changes inherited from Mermaid 12:

- Requires Node.js `>=22.12.0` (declared in `engines`), ES2024, and Safari 17.4+.
- The default layout is now `elk` and the default look is `neo`. To keep the v11 visuals, set `layout: "dagre"` and `look: "classic"` in your Mermaid config.
- `defaultRenderer` was removed from `MermaidConfig`.
