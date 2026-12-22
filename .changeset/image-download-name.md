---
"streamdown": patch
---

Decode the file name when downloading an image, so `my%20chart.png` is saved as `my chart.png` and names in non-Latin scripts stay readable.
