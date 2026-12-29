# @streamdown/mermaid

## 2.0.0

### Major Changes

- 14e37c5: Upgrade to Mermaid 12 (`mermaid@^12.2.0`) and drop Mermaid 11. Mermaid 12.2.0 is the first 12.x release that depends on a patched `katex` (`^0.18.0`), so consumers no longer need overrides or a duplicate Mermaid copy.

  Breaking changes inherited from Mermaid 12:

  - Requires Node.js `>=22.12.0` (declared in `engines`), ES2024, and Safari 17.4+.
  - The default layout is now `elk` and the default look is `neo`. To keep the v11 visuals, set `layout: "dagre"` and `look: "classic"` in your Mermaid config.
  - `defaultRenderer` was removed from `MermaidConfig`.
  - `katex` is upgraded to `^0.18.0`, which prefixes its internal CSS classes (e.g. `base` -> `katex-base`). Mermaid renders math labels with native MathML by default, so this only affects apps that enable `forceLegacyMathML` (or `legacyMathML` on browsers without MathML); those apps should make sure their `katex/dist/katex.min.css` stylesheet comes from KaTeX `>=0.18`.

## 1.0.6

### Patch Changes

- 4a65c98: Isolate each view's Mermaid configuration and serialize initialization with rendering so permissive settings cannot leak into default-configured diagrams sharing the plugin or Mermaid singleton.

## 1.0.5

### Patch Changes

- 825735d: Raise minimum versions of runtime dependencies (`marked`, `tailwind-merge`, `decode-named-character-reference`, `mdast-util-gfm-autolink-literal`, `katex`, `mermaid`).

## 1.0.4

### Patch Changes

- db1a468: Add an option to use Mermaid's native theme and font defaults.
- 7dcabc6: Support `exactOptionalPropertyTypes`: add `| undefined` to optional props in the plugin option types so possibly-`undefined` values can be forwarded to `createCodePlugin`, `createMathPlugin` and `createMermaidPlugin` without type errors

## 1.0.3

### Patch Changes

- 0c2efd7: upgrade dependencies

## 1.0.2

### Patch Changes

- ac25c6b: Fix incorrect zoom-out icon SVG in Mermaid preview plugin.
- 6b42a85: Remove CJS builds
- a1e2fad: Patch upstream security vulnerability

## 1.0.1

### Patch Changes

- 0b80aed: Plugins
