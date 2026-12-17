---
"streamdown": patch
---

Declare `@types/react` as an optional peer dependency. The published types import from `react`, so package managers that keep packages outside the project, such as pnpm with `virtualStoreType: global`, need it to link the React types next to `streamdown`.
