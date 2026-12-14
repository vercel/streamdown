# @streamdown/mermaid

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
