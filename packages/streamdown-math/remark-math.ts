/**
 * Adapted from remark-math@6.0.0 (`lib/index.js`) — MIT, © Titus Wormer.
 *
 * Original: <https://github.com/remarkjs/remark-math>
 *
 * Ported to TypeScript so `@streamdown/math` can depend on the inlined
 * micromark math syntax (instead of `micromark-extension-math`, which pulls in
 * `katex@^0.16`) while still using `mdast-util-math` for the mdast layer.
 */

import type { Root } from "mdast";
import type { ToOptions } from "mdast-util-math";
import { mathFromMarkdown, mathToMarkdown } from "mdast-util-math";
import type { Extension as MicromarkExtension } from "micromark-util-types";
import type { Plugin } from "unified";
import { math } from "./micromark-math/syntax";

const emptyOptions: Readonly<ToOptions> = {};

type FromMarkdownExtension = ReturnType<typeof mathFromMarkdown>;
type ToMarkdownExtension = ReturnType<typeof mathToMarkdown>;

/**
 * The subset of `unified`’s data that remark registers math extensions on.
 */
interface MathProcessorData {
  fromMarkdownExtensions?: (FromMarkdownExtension[] | FromMarkdownExtension)[];
  micromarkExtensions?: MicromarkExtension[];
  toMarkdownExtensions?: ToMarkdownExtension[];
}

/**
 * Add support for math.
 */
const remarkMath: Plugin<[(Readonly<ToOptions> | null | undefined)?], Root> =
  function (options) {
    const settings = options || emptyOptions;
    const data = this.data() as MathProcessorData;

    const micromarkExtensions = data.micromarkExtensions ?? [];
    const fromMarkdownExtensions = data.fromMarkdownExtensions ?? [];
    const toMarkdownExtensions = data.toMarkdownExtensions ?? [];

    data.micromarkExtensions = micromarkExtensions;
    data.fromMarkdownExtensions = fromMarkdownExtensions;
    data.toMarkdownExtensions = toMarkdownExtensions;

    micromarkExtensions.push(math(settings));
    fromMarkdownExtensions.push(mathFromMarkdown());
    toMarkdownExtensions.push(mathToMarkdown(settings));
  };

export default remarkMath;
