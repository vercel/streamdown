---
"streamdown": minor
---

Add the `animateOnMount` prop. It defaults to `true`, which keeps the current behaviour. With `animateOnMount={false}`, text that is already present when Streamdown mounts is shown without animation, and only text that arrives afterwards animates. This stops a component that mounts again over text it already showed, such as a row in a virtualized message list, from fading every word in again.
