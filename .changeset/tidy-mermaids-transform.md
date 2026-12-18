---
"streamdown": patch
---

Apply caller-supplied urlTransform restrictions to Mermaid URLs before rendering and in returned SVG, including with default rehype plugins. Invalidate rendered diagrams when the callback changes and avoid transforming proxied image URLs twice.
