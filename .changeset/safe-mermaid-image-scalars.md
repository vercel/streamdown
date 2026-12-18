---
"streamdown": patch
---

Avoid quadratic backtracking when checking Mermaid image metadata. When URL restrictions are active, reject diagram sources over 50,000 characters before hashing or sanitizing, even if Mermaid's configured `maxTextSize` is larger. Unrestricted rendering is unchanged.
