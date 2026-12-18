# @streamdown/math

## 1.1.0

### Minor Changes

- ba57310: Inline `rehype-katex` and the `remark-math` syntax extension so `katex` can be upgraded to `^0.19.1` (GHSA-238p-pmpm-9mq7) without overrides. Make sure your `katex/dist/katex.min.css` import resolves to KaTeX ≥ 0.18, which prefixed its internal CSS classes.

### Patch Changes

- 825735d: Raise minimum versions of runtime dependencies (`marked`, `tailwind-merge`, `decode-named-character-reference`, `mdast-util-gfm-autolink-literal`, `katex`, `mermaid`).

## 1.0.4

### Patch Changes

- 7dcabc6: Support `exactOptionalPropertyTypes`: add `| undefined` to optional props in the plugin option types so possibly-`undefined` values can be forwarded to `createCodePlugin`, `createMathPlugin` and `createMermaidPlugin` without type errors

## 1.0.3

### Patch Changes

- 0c2efd7: upgrade dependencies

## 1.0.2

### Patch Changes

- 6b42a85: Remove CJS builds

## 1.0.1

### Patch Changes

- 0b80aed: Plugins
