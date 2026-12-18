/**
 * Adapted from rehype-katex@7.0.1 (`lib/index.js` and `index.d.ts`) — MIT,
 * © Titus Wormer.
 *
 * Original: <https://github.com/remarkjs/remark-math>
 *
 * Ported to TypeScript so `@streamdown/math` can render math itself and drop
 * the upstream `rehype-katex` dependency (whose `katex@^0.16` range blocks the
 * security fix).
 */

import type { Element, ElementContent, Root } from "hast";
import { fromHtmlIsomorphic } from "hast-util-from-html-isomorphic";
import { toText } from "hast-util-to-text";
import katex, { type KatexOptions } from "katex";
import { SKIP, visitParents } from "unist-util-visit-parents";
import type { VFile } from "vfile";

/**
 * Configuration (matches `rehype-katex`; `displayMode` and `throwOnError` are
 * managed by this plugin).
 */
export type Options = Omit<KatexOptions, "displayMode" | "throwOnError">;

const emptyOptions: Readonly<Options> = {};
const emptyClasses: ReadonlyArray<string | number> = [];

/**
 * Render elements with a `language-math` (or `math-display`, `math-inline`)
 * class with KaTeX.
 */
export default function rehypeKatex(
  options?: Readonly<Options> | null | undefined
) {
  const settings = options || emptyOptions;

  return (tree: Root, file: VFile): undefined => {
    // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: "Faithful port of rehype-katex@7.0.1"
    visitParents(tree, "element", (element, parents) => {
      const classes = Array.isArray(element.properties.className)
        ? element.properties.className
        : emptyClasses;
      // This class can be generated from markdown with ` ```math `.
      const languageMath = classes.includes("language-math");
      // This class is used by `remark-math` for flow math (block, `$$\nmath\n$$`).
      const mathDisplay = classes.includes("math-display");
      // This class is used by `remark-math` for text math (inline, `$math$`).
      const mathInline = classes.includes("math-inline");
      let displayMode = mathDisplay;

      // Any class is fine.
      if (!(languageMath || mathDisplay || mathInline)) {
        return;
      }

      let parent = parents.at(-1);
      let scope: Element = element;

      // If this was generated with ` ```math `, replace the `<pre>` and use
      // display.
      if (
        element.tagName === "code" &&
        languageMath &&
        parent &&
        parent.type === "element" &&
        parent.tagName === "pre"
      ) {
        scope = parent;
        parent = parents.at(-2);
        displayMode = true;
      }

      /* c8 ignore next -- verbose to test. */
      if (!parent) {
        return;
      }

      const value = toText(scope, { whitespace: "pre" });

      let result: ElementContent[] | string;

      try {
        result = katex.renderToString(value, {
          ...settings,
          displayMode,
          throwOnError: true,
        });
      } catch (error) {
        const cause = error as Error;
        const ruleId = cause.name.toLowerCase();

        file.message("Could not render math with KaTeX", {
          ancestors: [...parents, element],
          cause,
          place: element.position,
          ruleId,
          source: "rehype-katex",
        });

        // KaTeX *should* handle `ParseError` itself, but not others.
        // it doesn’t always:
        // <https://github.com/remarkjs/react-markdown/issues/853>
        try {
          result = katex.renderToString(value, {
            ...settings,
            displayMode,
            strict: "ignore",
            throwOnError: false,
          });
        } catch {
          // Generate similar markup if this is another error.
          // See: <https://github.com/KaTeX/KaTeX/blob/5dc7af0/docs/error.md>.
          result = [
            {
              type: "element",
              tagName: "span",
              properties: {
                className: ["katex-error"],
                style: `color:${settings.errorColor || "#cc0000"}`,
                title: String(error),
              },
              children: [{ type: "text", value }],
            },
          ];
        }
      }

      if (typeof result === "string") {
        const root = fromHtmlIsomorphic(result, { fragment: true });
        // Cast as we don’t expect `doctypes` in KaTeX result.
        result = root.children as ElementContent[];
      }

      const children = parent.children as ElementContent[];
      const index = children.indexOf(scope);
      children.splice(index, 1, ...result);
      return SKIP;
    });
  };
}
