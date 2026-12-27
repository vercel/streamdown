---
"remend": patch
---

Keep a `[` inside math from getting a link closer. A formula with a half-open interval such as `$$x \in [0, 1)$$` got `](streamdown:incomplete-link)` added, and when the formula ended the answer, the marker stayed and the formula was not drawn. In text-only mode the `[` was removed instead. Single-dollar math such as `$x \in [0, 1)$` counts only when `inlineKatex` is on. Links whose text holds math, and links before or after a formula, heal as before.
