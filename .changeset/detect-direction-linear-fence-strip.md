---
"streamdown": patch
---

Strip fenced code in `detectTextDirection` with a linear scan instead of a backreference regex (CodeQL `js/polynomial-redos`). Output is unchanged.
