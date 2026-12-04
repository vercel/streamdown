/**
 * Adapted from micromark-extension-math@3.1.0 (`lib/syntax.js` and
 * `index.d.ts`) — MIT, © Titus Wormer.
 *
 * Original: <https://github.com/micromark/micromark-extension-math>
 *
 * Ported to TypeScript so `@streamdown/math` no longer depends on
 * `micromark-extension-math` (and therefore `katex@^0.16`). Only the syntax
 * half is ported; `mathHtml` is intentionally omitted.
 */

import { codes } from "micromark-util-symbol";
import type { Extension } from "micromark-util-types";
import { mathFlow } from "./math-flow";
import { mathText } from "./math-text";

/**
 * Configuration.
 */
export interface Options {
  /**
   * Whether to support math (text) with a single dollar (default: `true`).
   *
   * Single dollars work in Pandoc and many other places, but often interfere
   * with “normal” dollars in text.
   * If you turn this off, you can use two or more dollars for text math.
   */
  singleDollarTextMath?: boolean | null | undefined;
}

/**
 * Create an extension for `micromark` to enable math syntax.
 */
export function math(options?: Options | null | undefined): Extension {
  return {
    flow: { [codes.dollarSign]: mathFlow },
    text: { [codes.dollarSign]: mathText(options) },
  };
}

// Augment token types, mirroring `micromark-extension-math@3.1.0`.
declare module "micromark-util-types" {
  /**
   * Compile data.
   */
  interface CompileData {
    mathFlowOpen?: boolean;
  }

  /**
   * Token types.
   */
  interface TokenTypeMap {
    mathFlow: "mathFlow";
    mathFlowFence: "mathFlowFence";
    mathFlowFenceMeta: "mathFlowFenceMeta";
    mathFlowFenceSequence: "mathFlowFenceSequence";
    mathFlowValue: "mathFlowValue";
    mathText: "mathText";
    mathTextData: "mathTextData";
    mathTextPadding: "mathTextPadding";
    mathTextSequence: "mathTextSequence";
  }
}
