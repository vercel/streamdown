/**
 * Adapted from micromark-extension-math@3.1.0 (`lib/math-text.js`) — MIT,
 * © Titus Wormer.
 *
 * Original: <https://github.com/micromark/micromark-extension-math>
 *
 * Ported to TypeScript so `@streamdown/math` no longer depends on
 * `micromark-extension-math` (and therefore `katex@^0.16`). Only the syntax
 * half is ported; the `mathHtml` compiler (which imports `katex`) is not.
 */

import { ok as assert } from "devlop";
import { markdownLineEnding } from "micromark-util-character";
import { codes, types } from "micromark-util-symbol";
import type {
  Construct,
  Effects,
  Event,
  State,
  Token,
  TokenizeContext,
} from "micromark-util-types";
import type { Options } from "./syntax";

/**
 * Create a tokenizer for math (text).
 */
export function mathText(options?: Options | null | undefined): Construct {
  const options_ = options || {};
  let single = options_.singleDollarTextMath;

  if (single === null || single === undefined) {
    single = true;
  }

  return {
    tokenize: tokenizeMathText,
    resolve: resolveMathText,
    previous,
    name: "mathText",
  };

  /**
   * Start of math (text).
   */
  function tokenizeMathText(
    this: TokenizeContext,
    effects: Effects,
    ok: State,
    nok: State
  ): State {
    const self = this;
    let sizeOpen = 0;
    let size: number;
    let token: Token;

    return start;

    /**
     * Start of math (text).
     *
     * ```markdown
     * > | $a$
     *     ^
     * > | \$a$
     *      ^
     * ```
     */
    function start(code: number | null): State | undefined {
      assert(code === codes.dollarSign, "expected `$`");
      assert(previous.call(self, self.previous), "expected correct previous");
      effects.enter("mathText");
      effects.enter("mathTextSequence");
      return sequenceOpen(code);
    }

    /**
     * In opening sequence.
     *
     * ```markdown
     * > | $a$
     *     ^
     * ```
     */
    function sequenceOpen(code: number | null): State | undefined {
      if (code === codes.dollarSign) {
        effects.consume(code);
        sizeOpen++;
        return sequenceOpen;
      }

      // Not enough markers in the sequence.
      if (sizeOpen < 2 && !single) {
        return nok(code);
      }

      effects.exit("mathTextSequence");
      return between(code);
    }

    /**
     * Between something and something else.
     *
     * ```markdown
     * > | $a$
     *      ^^
     * ```
     */
    function between(code: number | null): State | undefined {
      if (code === codes.eof) {
        return nok(code);
      }

      if (code === codes.dollarSign) {
        token = effects.enter("mathTextSequence");
        size = 0;
        return sequenceClose(code);
      }

      // Tabs don’t work, and virtual spaces don’t make sense.
      if (code === codes.space) {
        effects.enter("space");
        effects.consume(code);
        effects.exit("space");
        return between;
      }

      if (markdownLineEnding(code)) {
        effects.enter(types.lineEnding);
        effects.consume(code);
        effects.exit(types.lineEnding);
        return between;
      }

      // Data.
      effects.enter("mathTextData");
      return data(code);
    }

    /**
     * In data.
     *
     * ```markdown
     * > | $a$
     *      ^
     * ```
     */
    function data(code: number | null): State | undefined {
      if (
        code === codes.eof ||
        code === codes.space ||
        code === codes.dollarSign ||
        markdownLineEnding(code)
      ) {
        effects.exit("mathTextData");
        return between(code);
      }

      effects.consume(code);
      return data;
    }

    /**
     * In closing sequence.
     *
     * ```markdown
     * > | `a`
     *       ^
     * ```
     */
    function sequenceClose(code: number | null): State | undefined {
      // More.
      if (code === codes.dollarSign) {
        effects.consume(code);
        size++;
        return sequenceClose;
      }

      // Done!
      if (size === sizeOpen) {
        effects.exit("mathTextSequence");
        effects.exit("mathText");
        return ok(code);
      }

      // More or less accents: mark as data.
      token.type = "mathTextData";
      return data(code);
    }
  }
}

/**
 * Resolver.
 */
// biome-ignore lint/complexity/noExcessiveCognitiveComplexity: "Faithful port of micromark-extension-math@3.1.0"
function resolveMathText(events: Event[]): Event[] {
  let tailExitIndex = events.length - 4;
  let headEnterIndex = 3;
  let index: number;
  let enter: number | undefined;

  // If we start and end with an EOL or a space.
  if (
    (events[headEnterIndex][1].type === types.lineEnding ||
      events[headEnterIndex][1].type === "space") &&
    (events[tailExitIndex][1].type === types.lineEnding ||
      events[tailExitIndex][1].type === "space")
  ) {
    index = headEnterIndex;

    // And we have data.
    while (++index < tailExitIndex) {
      if (events[index][1].type === "mathTextData") {
        // Then we have padding.
        events[tailExitIndex][1].type = "mathTextPadding";
        events[headEnterIndex][1].type = "mathTextPadding";
        headEnterIndex += 2;
        tailExitIndex -= 2;
        break;
      }
    }
  }

  // Merge adjacent spaces and data.
  index = headEnterIndex - 1;
  tailExitIndex++;

  while (++index <= tailExitIndex) {
    if (enter === undefined) {
      if (
        index !== tailExitIndex &&
        events[index][1].type !== types.lineEnding
      ) {
        enter = index;
      }
    } else if (
      index === tailExitIndex ||
      events[index][1].type === types.lineEnding
    ) {
      events[enter][1].type = "mathTextData";

      if (index !== enter + 2) {
        events[enter][1].end = events[index - 1][1].end;
        events.splice(enter + 2, index - enter - 2);
        tailExitIndex -= index - enter - 2;
        index = enter + 2;
      }

      enter = undefined;
    }
  }

  return events;
}

/**
 * Guard: whether the previous code can come before math (text).
 */
function previous(this: TokenizeContext, code: number | null): boolean {
  // If there is a previous code, there will always be a tail.
  return (
    code !== codes.dollarSign ||
    this.events.at(-1)?.[1].type === types.characterEscape
  );
}
