---
"streamdown": patch
---

Copy table links as real anchors in the HTML clipboard entry. With link safety on, a link renders as a button, so pasting a copied table as rich text gave text that was not a link. The copied HTML now has an `<a href>` with the same address and content, and the rendered table is unchanged.
