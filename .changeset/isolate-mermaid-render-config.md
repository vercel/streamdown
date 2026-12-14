---
"@streamdown/mermaid": patch
---

Isolate each view's Mermaid configuration and serialize initialization with rendering so permissive settings cannot leak into default-configured diagrams sharing the plugin or Mermaid singleton.
