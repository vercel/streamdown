---
"@streamdown/cjk": minor
"streamdown": patch
---

Add a `singleTilde` option to `createCjkPlugin`. Set it to `false` to keep `~text~` literal while still rendering `~~text~~` as strikethrough. Streamdown applies the explicit setting to directly registered GFM plugins so they do not parse single tildes as strikethrough when disabled. Omitting the option preserves existing behavior.
