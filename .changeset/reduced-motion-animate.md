---
"streamdown": patch
---

Respect `prefers-reduced-motion: reduce` in the streaming animation. `slideUp`, `blurIn` and custom animations now fall back to the opacity-only `fadeIn`, so words no longer move or blur for users who asked for less motion.
