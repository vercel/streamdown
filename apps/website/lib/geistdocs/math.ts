import { createMathPlugin } from "@streamdown/math";

// `remark-math` defaults `singleDollarTextMath` to `true`, while
// `@streamdown/math` defaults it to `false`; pass `true` to keep the docs
// parsing `$…$` exactly as before. KaTeX's default error color is `#cc0000`,
// whereas `@streamdown/math` uses `var(--color-muted-foreground)`.
export const math = createMathPlugin({ singleDollarTextMath: true });
