---
"streamdown": patch
---

Apply `rehype-harden` URL restrictions and caller `urlTransform` callbacks to Mermaid diagrams. Fenced `mermaid` blocks are rendered in the browser and bypassed `allowedImagePrefixes`/`allowedLinkPrefixes` and `urlTransform`, so a diagram could load an image from any origin (`<img>` in an HTML label, an `@{ img: "..." }` shape, CSS in `themeCSS`) without a click. When a `rehype-harden` entry restricts URLs or `urlTransform` is provided, HTML labels are turned off (and cannot be turned back on from inside the diagram), disallowed image shapes and CSS are removed from the source in linear time (with a 50,000-character source limit) before `mermaid.render()` runs, and the rendered SVG is checked before it is displayed or downloaded. Set `mermaid={{ unsecureRawMermaidRender: true }}` to opt out.
