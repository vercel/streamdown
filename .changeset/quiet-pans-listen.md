---
"remend": patch
---

Don't close a marker that sits alone inside brackets or quotes, such as `(*)` or `COUNT(*)`. It was read as an unfinished emphasis opener, so a stray `*` was appended and the text after it turned italic.
