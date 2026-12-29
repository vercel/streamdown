# @streamdown/cjk

## 1.0.8

### Patch Changes

- 91c047d: Keep bold, italic and strikethrough around a bare URL followed by CJK punctuation. `**https://example.com/**、続き` now links to `https://example.com/` in bold instead of linking to `https://example.com/**` with the asterisks showing, and `~https://example.com/~、続き` is struck through unless `singleTilde` is `false`. remend gets an opt-in `cjkAutolinkBoundary` option that ends bare URLs at the same CJK punctuation, which Streamdown turns on with `plugins.cjk`, so streaming no longer adds a closing `**` that turns the rest of the text bold. Without the option remend follows GFM and keeps URLs going past CJK punctuation.
- 1d7f7fa: Keep emphasis and strikethrough markers out of later link destinations in lists like `**https://example.com/a**、**https://example.com/b**。`.

## 1.0.7

### Patch Changes

- 16f379e: Add a `singleTilde` option to `createCjkPlugin`. Set it to `false` to keep `~text~` literal while still rendering `~~text~~` as strikethrough. Streamdown applies the explicit setting to directly registered GFM plugins so they do not parse single tildes as strikethrough when disabled. Omitting the option preserves existing behavior.

## 1.0.6

### Patch Changes

- 825735d: Raise minimum versions of runtime dependencies (`marked`, `tailwind-merge`, `decode-named-character-reference`, `mdast-util-gfm-autolink-literal`, `katex`, `mermaid`).

## 1.0.5

### Patch Changes

- 072ce7e: Split `www.` autolinks at CJK punctuation too, so `www.example.com。谢谢` links to `http://www.example.com` and leaves `。谢谢` as text.

## 1.0.4

### Patch Changes

- 8cb3bc7: Re-linkify bare URLs that follow CJK punctuation when splitting GFM autolink literals (e.g. URLs separated by fullwidth semicolons).

## 1.0.3

### Patch Changes

- 6f1ea07: Updated `remark-cjk-friendly` and `remark-cjk-friendly-gfm-strikethrough` from v1.x to v2.x. The only breaking change in v2.0.0 is dropping Node.js 16 support, which Streamdown has already dropped (requires Node.js ≥18), so there is no actual impact. The actual code is identical to the latest v1.x release (v2.0.1 only added the ability to import package.json).

## 1.0.2

### Patch Changes

- 6b42a85: Remove CJS builds

## 1.0.1

### Patch Changes

- 0b80aed: Plugins
