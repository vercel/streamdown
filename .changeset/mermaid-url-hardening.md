---
"streamdown": patch
---

Apply `rehype-harden` URL restrictions and `urlTransform` to Mermaid diagrams. Fenced `mermaid` blocks are rendered in the browser and bypassed them, so a diagram could load an image from any origin (`<img>` in a label, an `@{ img: "..." }` shape, CSS `url(...)`) or link to any site. The diagram source is now cleaned before `mermaid.render()` runs, because Mermaid requests images while it lays the diagram out, and the rendered SVG is checked before it is displayed, downloaded as SVG, or exported as PNG. The source checks include YAML escaped line continuations and eight-digit Unicode escapes, so configuration cannot hide a CSS resource URL until layout.
