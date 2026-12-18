---
"streamdown": patch
---

Apply `rehype-harden` URL restrictions to Mermaid diagrams. Fenced `mermaid` blocks are rendered in the browser and bypassed `allowedImagePrefixes`/`allowedLinkPrefixes`, so a diagram could load an image from any origin (`<img>` in an HTML label, an `@{ img: "..." }` shape, CSS in `themeCSS`) without a click. When a `rehype-harden` entry restricts URLs, HTML labels are turned off (and cannot be turned back on from inside the diagram), disallowed image shapes and CSS are removed from the source before `mermaid.render()` runs, and the rendered SVG is checked before it is displayed or downloaded. Set `mermaid={{ unsecureRawMermaidRender: true }}` to opt out.
