---
"remend": patch
---

Leave indented code blocks alone. A message ending in code indented by four spaces or a tab showed the repairs as part of the code: `char **argv)` became `char **argv)**`, and `rows[0` became `rows[0](streamdown:incomplete-link)`. Indented lines that may belong to a list item, footnote, paragraph, HTML block or open `$$` are still repaired as before. With `inlineKatex`, a `$` before a code block, fenced or indented, no longer adds another one to the code.
